import type { RewrittenScriptArtifact } from './types'
import type { ReviewEdit } from './rewrite-review'
import { hasCommerceSignal, originalProducts, safeRewriteChange } from './product-protection'

export const fieldLabels = {
  dialogue:'对白', visualAction:'动作', location:'地点', beat:'节拍', highlightNote:'导演提示',
  durationSec:'时长', voiceover:'旁白', onscreenText:'花字', voiceTone:'人物声线',
} as const
export type RevisionField = keyof typeof fieldLabels
export type RevisionEdit = Omit<ReviewEdit,'field'> & {
  field: RevisionField; character?: string; dependsOn?: string[]
}
export const defaults: RevisionField[] = ['dialogue','visualAction']
export const changeId = (e: RevisionEdit) => `${e.scene}/${e.field}${e.field === 'voiceTone' ? `/${e.character}` : ''}`
export const fieldName = (e: RevisionEdit) => `第 ${e.scene} 场 · ${e.character ? e.character + ' · ' : ''}${fieldLabels[e.field]}`

// Keep source products protected. Repetition in stage directions alone is not
// sufficient evidence for adding a new commercial restriction on a prop.
export function revisionProducts(source: string, script: RewrittenScriptArtifact) {
  const names = originalProducts(source)
  for (const name of originalProducts(script.fullScriptText)) {
    if (script.scenes.some(s => {
      const text = [s.dialogue,s.voiceover,s.onscreenText].join('\n')
      return text.includes(name) && (hasCommerceSignal(text) || /价格|\d+块|促销|下单/.test(text))
    })) names.push(name)
  }
  return [...new Set(names)]
}

function original(script:RewrittenScriptArtifact, edit:RevisionEdit) {
  const scene = script.scenes.find(s=>s.sceneIndex===edit.scene)
  if (!scene || !Object.hasOwn(fieldLabels,edit.field)) return
  if (edit.field === 'voiceTone') {
    const matches = script.characters?.filter(c=>c.name===edit.character)
    if (matches?.length === 1 && edit.character) return matches[0].voiceTone
    return
  }
  return String(scene[edit.field] ?? '')
}

export function validateChanges(script:RewrittenScriptArtifact, candidates:unknown, names:string[],
  targets:Set<number>, fields:RevisionField[], locked:RevisionEdit[] = []) {
  if (!Array.isArray(candidates) || !candidates.length || candidates.length > 12 || candidates.length + locked.length > 24)
    throw Error('本轮需提供 1 至 12 条修订，合并保留项后最多 24 条。')
  const seen = new Set(locked.map(changeId))
  const voices = new Set(locked.map(e=>e.character).filter(Boolean))
  const edits: RevisionEdit[] = []
  const errors: string[] = []
  for (const [index,value] of candidates.entries()) {
    const {scene,field,before,after,reason,character,dependsOn} = value || {}
    const e: RevisionEdit = {scene,field,before,after,reason,...(field==='voiceTone'?{character}:{}),...(dependsOn?{dependsOn}:{})}
    const id = changeId(e)
    const valid = targets.has(scene) && fields.includes(field) && !seen.has(id) &&
      (field!=='voiceTone' || (typeof character==='string' && !voices.has(character))) &&
      (dependsOn===undefined || (Array.isArray(dependsOn) && dependsOn.length<=24 && dependsOn.every(k=>typeof k==='string' && k.length<=200))) &&
      typeof before==='string' && original(script,e)===before && typeof after==='string' && !!after.trim() && after.length<=4000 &&
      before.trim()!==after.trim() && typeof reason==='string' && !!reason.trim() && reason.length<=2000 &&
      (field==='durationSec' ? /^(?:[2-9]|[1-9]\d|1[0-7]\d|180)$/.test(after) : safeRewriteChange(field,before,after,names))
    if (!valid) {
      errors.push(`第 ${index+1} 条未通过授权范围、原文或商品保护校验`)
      continue
    }
    seen.add(id)
    if (e.character) voices.add(e.character)
    edits.push(e)
  }
  return {edits,errors}
}

// Both the verification request and the editor use this exact materialization.
export function applyRevision(script:RewrittenScriptArtifact, edits:RevisionEdit[]) {
  if (edits.some(e=>original(script,e)!==e.before)) return
  const scenes = script.scenes.map(s=>edits.filter(e=>e.scene===s.sceneIndex && e.field!=='voiceTone')
    .reduce((row,e)=>({...row,[e.field]:e.field==='durationSec'?Number(e.after):e.after}),s))
  const characters = script.characters?.map(c=>{
    const edit = edits.find(e=>e.field==='voiceTone' && e.character===c.name)
    return edit ? {...c,voiceTone:edit.after} : c
  })
  return {...script,scenes,characters,estimatedDurationSec:scenes.reduce((n,s)=>n+s.durationSec,0)}
}
