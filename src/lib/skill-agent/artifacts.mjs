import { letters as clean, shotTimeline, spokenText as speech } from './shot-timeline.mjs'
const unquotedSpeech = (s) =>
  clean(
    String(s ?? '')
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .replace(/^(?:[（(][^）)\n]{1,24}[）)]\s*)+/, '')
          .replace(/^[\p{L}\p{N}_·-]{1,16}(?:[（(][^）)\n]{1,16}[）)])?\s*[：:]\s*/u, '')
          .replace(/[（(][^）)\n]{1,24}[）)]/g, ''),
      )
      .join(''),
  )
export function decodeResult(text) {
  const body = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')
  if (!body) throw Error('成果为空')
  if (/^[{]/.test(body) || /^\[\s*(?:[\[{"]|\])/.test(body)) return JSON.parse(body)
  return text
}
export function combineBatches(batches) {
  if (!Array.isArray(batches) || !batches.length) throw Error('缺少分镜批次')
  return {
    shots: batches
      .flatMap((b) => b.shots ?? b)
      .map((s, i) => ({ ...s, shotIndex: i + 1, shotId: `shot_${i + 1}` })),
  }
}
export function convert(stage, raw, project = {}) {
  const data = structuredClone(raw),
    issues = [],
    changes = []
  const flag = (where, msg) => issues.push(`${where} · ${msg}`)
  const result = { data, issues, changes, guards: 0, ready: false }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    flag('原文', '保留为独立成果，未转换为生产字段')
    return result
  }
  const key = { script_rewrite: 'scenes', asset_extraction: 'items', storyboard: 'shots' }[stage]
  if (!key || !Array.isArray(data[key]) || !data[key].length) {
    flag('原文', '缺少可交接的结构化列表，保留独立成果')
    return result
  }
  const ids = new Set(),
    covered = new Set(),
    assets = new Set(project.items?.map((a) => a.id)),
    dialogue = new Map()
  let last = 0
  const alias = (row, to, from, at) => {
    if (!row[to] && typeof row[from] === 'string') {
      row[to] = row[from]
      changes.push(`${at} ${from} → ${to}`)
    }
  }
  if (stage === 'script_rewrite') {
    if (data.characters != null && !Array.isArray(data.characters)) {
      flag('剧本', '人物列表格式异常')
      return result
    }
    for (const [i, c] of (data.characters ?? []).entries())
      if (c && typeof c === 'object') {
        for (const [k, v] of Object.entries({
          name: 'characterName',
          description: 'profile',
          persona: 'personality',
          voiceTone: 'voiceStyle',
          appearance: 'visualDescription',
          costume: 'clothing',
        }))
          alias(c, k, v, `人物 ${i + 1}`)
      }
    alias(data, 'conflictArc', 'lockedArc', '剧本')
  }
  for (const [index, s] of data[key].entries()) {
    const at = `第 ${index + 1} ${key === 'shots' ? '镜' : key === 'items' ? '项' : '场'}`
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      flag(at, '条目格式无效')
      continue
    }
    const id = key === 'shots' ? s.shotId : key === 'items' ? s.id : s.sceneIndex
    if (!id || ids.has(id)) flag(at, '标识为空或重复')
    ids.add(id)
    if (key === 'items') {
      if (!s.name || !s.kind) flag(at, '缺少名称或类型')
      if (s.kind === 'character') alias(s, 'voiceProfile', 'voiceTone', at)
      if (s.sourceAssetId && !data.items.some((a) => a?.id === s.sourceAssetId && a !== s))
        flag(at, '缺少主体资产')
      continue
    }
    const n = s.sceneIndex,
      end = s.sceneEndIndex ?? n,
      d = s.durationSec
    if (
      !Number.isSafeInteger(n) ||
      n < 1 ||
      n < last ||
      !Number.isSafeInteger(end) ||
      end < n ||
      end - n > 1000
    ) {
      flag(at, '场号无效或顺序异常')
      continue
    }
    last = end
    if (!Number.isFinite(d) || d <= 0) flag(at, '无效时长')
    if (key === 'scenes') {
      if (!s.location || !s.visualAction || !s.beat) flag(at, '缺少地点、动作或节拍')
      continue
    }
    if (d > (project.maxShotDuration ?? 15)) flag(at, '超过单镜时长上限')
    if (s.shotIndex !== index + 1) flag(at, '镜号不连续')
    const g = s.negativeConstraints
    if (Array.isArray(g) && g.every((t) => typeof t === 'string' && t.trim())) {
      result.guards += g.length
      s.negativeConstraints = g.join('；')
      changes.push(`${at} ${g.length} 条约束 → 字符串`)
    } else if (g != null && typeof g !== 'string') flag(at, '约束类型异常，原值已保留')
    if (!Array.isArray(s.referencedAssetIds)) flag(at, '缺少资产 ID 列表')
    else for (const id of s.referencedAssetIds) if (!assets.has(id)) flag(at, `未核实资产 ${id}`)
    const p = s.videoPrompt
    if (typeof p !== 'string' || !p.trim()) {
      flag(at, '缺少视频提示词')
      continue
    }
    const source = n === end && project.scenes?.length === data.shots.length ? project.scenes[index] : undefined
    const timeline = shotTimeline(p, d, source?.sceneIndex === n ? source.cuts : undefined)
    for (let j = n; j <= end; j++) {
      covered.add(j)
      dialogue.set(j, (dialogue.get(j) ?? '') + timeline.spoken)
    }
    for (const issue of timeline.issues) flag(at, issue)
  }
  if (key === 'shots') {
    if (!project.scenes?.length) flag('剧本', '未提供确认稿，未核对白和覆盖范围')
    for (const scene of project.scenes ?? []) {
      const n = scene.sceneIndex,
        at = `第 ${n} 场`,
        text = String(scene.dialogue ?? '')
      if (!covered.has(n)) {
        flag(at, '未覆盖')
        continue
      }
      covered.delete(n)
      const quotedExpected = speech(text)
      const actual = dialogue.get(n) ?? ''
      if (quotedExpected) {
        if (!actual.includes(quotedExpected)) flag(at, '对白与确认稿不一致，请核查原文')
      } else {
        const plainExpected = unquotedSpeech(text)
        if (plainExpected && !actual) flag(at, '没有可定位的逐字引语，请人工确认对白是否完整')
        else if (plainExpected && !actual.includes(plainExpected)) {
          flag(at, '对白与确认稿不一致，请核查原文')
        }
      }
    }
    if (project.scenes?.length && covered.size) flag('剧本', `未匹配场号 ${[...covered].join(', ')}`)
  }
  if (project.lockedProduct && !JSON.stringify(data).includes(project.lockedProduct))
    flag('商品', '未找到已锁定的商品名')
  result.ready = issues.length === 0
  return result
}
