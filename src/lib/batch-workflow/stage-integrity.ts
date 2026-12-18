import { sourceText, reviewKey } from './rewrite-review'
import type { BatchItemDTO, StoryboardArtifact, WorkflowStage, WorkflowAssetItem } from './types'

export function activeRewrite(item: BatchItemDTO) {
  return item.stageStates?.script_rewrite?.status === 'skipped' ? undefined : item.stageOutputs.script_rewrite
}

// Only stable identities belong in this key. Image job status, URLs and selections can change independently.
export function identity(value: unknown) {
  const data = JSON.stringify(value)
  let a = 0, b = 0
  for (let i=0;i<data.length;i++) {
    a = Math.imul(a ^ data.charCodeAt(i),16777619)
    b = Math.imul(b + data.charCodeAt(i),31)
  }
  return `${data.length}-${a}-${b}`
}
export function scriptIdentity(item: BatchItemDTO) {
  const script = activeRewrite(item)
  return script?.scenes ? reviewKey('',script) : identity(sourceText(item))
}
export function assetIdentities(item: BatchItemDTO) {
  return identity((item.stageOutputs.asset_extraction?.items || []).map(a => [a.id, a.kind, a.name, a.aliases || [], a.roleOrUsage, a.voiceProfile]))
}

function matches(a: WorkflowAssetItem, name: string) {
  return [a.name, ...(Array.isArray(a.aliases) ? a.aliases : []), a.roleOrUsage].some(value => value?.includes(name))
}
function names(item: BatchItemDTO) {
  return [...new Set((activeRewrite(item)?.characters || []).map(c => c.name?.trim()).filter(Boolean))]
}
export function stageConflict(item: BatchItemDTO, stage: WorkflowStage) {
  if (stage !== 'storyboard' && stage !== 'video_gen') return ''
  const states = item.stageStates
  if (activeRewrite(item) && states?.script_rewrite?.stale) return 'S2 剧本已过期，请先核对上游剧本。'
  if (states?.asset_extraction?.stale) return 'S3 资产对应的上游已更新，请核对人物、服装和商品后再复用。'
  if (stage === 'video_gen' && item.stageOutputs.storyboardAssetKey && item.stageOutputs.storyboardAssetKey !== assetIdentities(item)) return '分镜生成后资产清单已改变，请核对镜头绑定。'
  if (item.stageOutputs.assetScriptKey && item.stageOutputs.assetScriptKey !== scriptIdentity(item)) return '提取资产后剧本已变化。请核对人物、造型和道具，可继续复用。'
  const cast = names(item)
  const people = (item.stageOutputs.asset_extraction?.items || []).filter(a => a.kind === 'character')
  // Legacy projects have no version key. Names provide a hint, never an automatic identity mapping.
  if (cast.length >= 2 && people.length >= 2 && !cast.some(n => people.some(a => matches(a,n)))) {
    return `S2 人物（${cast.slice(0,3).join('、')}）与 S3 人物资产（${people.slice(0,3).map(a => a.name).join('、')}）名称未匹配。可在安装包执行中指定造型对应关系、排除旧道具，或继续沿用现有资产。`
  }
  if (stage === 'video_gen' && states?.storyboard?.stale) return 'S4 分镜已过期，请先核对并重新生成分镜。'
  return ''
}

export type AssetReuse = { excluded: string[]; roles: Record<string,string> }
export function resolveReuse(item: BatchItemDTO, raw: unknown) {
  const assets = item.stageOutputs.asset_extraction?.items || []
  const cast = names(item)
  const config = (raw ?? {excluded:[],roles:{}}) as AssetReuse
  if (!Array.isArray(config.excluded) || config.excluded.length > assets.length || !config.roles || typeof config.roles !== 'object' || Array.isArray(config.roles)) throw Error('资产复用格式无效')
  const excluded = new Set(config.excluded)
  const byId = new Map(assets.map(a=>[a.id,a]))
  for (const id of excluded) if (!byId.has(id)) throw Error('排除的资产已变化，请重新选择')
  for (const [id,name] of Object.entries(config.roles)) {
    if (byId.get(id)?.kind !== 'character' || excluded.has(id) || !cast.includes(name)) throw Error('复用关系已变化，请重新核对角色与造型')
  }
  const selected = assets.filter(a=>!excluded.has(a.id))
  return { selected, config, cast }
}

export function shotWarnings(item: BatchItemDTO, shots: StoryboardArtifact['shots'], reuse?: AssetReuse) {
  const cast = names(item)
  const people = (item.stageOutputs.asset_extraction?.items || []).filter(a => a.kind === 'character')
  const missing = new Map<string,number[]>()
  const warnings: string[] = []
  const unbound = shots.filter(s=>!s.referencedAssetIds?.length).map(s=>s.shotIndex)
  if (unbound.length && item.stageOutputs.asset_extraction?.items?.length) warnings.push(`第 ${unbound.join('、')} 镜未绑定任何参考资产，请确认是否有意使用纯文字。`)
  for (const shot of shots) {
    const prompt=shot.videoPrompt || ''
    if (!/换手|转交|递给|交到|换到|接过/.test(prompt)) {
      const hands = new Map<string,string>()
      for (const m of prompt.matchAll(/([左右])手(?:仍|还|一把|紧紧|正)*(?:拿起|捏着|拿着|握着|攥紧|抓起|拎着|提着|托着)\s*@?([\p{Script=Han}]{2,8})(?=[，。；、\s])/gu)) {
        if (hands.has(m[2]) && hands.get(m[2]) !== m[1]) {
          warnings.push(`第 ${shot.shotIndex} 镜「${m[2]}」先后出现在不同手中，请核对是否换手或换人。`)
          break
        }
        hands.set(m[2],m[1])
      }
    }
    for (const name of cast) {
      if (!shot.videoPrompt?.includes(name) || people.some(a => shot.referencedAssetIds?.includes(a.id) && (reuse?.roles[a.id] ? reuse.roles[a.id] === name : matches(a,name)))) continue
      const rows = missing.get(name) || []
      rows.push(shot.shotIndex)
      missing.set(name,rows)
    }
  }
  return warnings.concat([...missing].map(([name,rows]) => `第 ${rows.join('、')} 镜提及「${name}」但未匹配人物资产，请区分实际出镜、画外音与台词提及。`))
}
