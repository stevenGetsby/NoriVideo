import type { WorkflowSkillDTO, WorkflowStage, SkillSourceMode } from './types'
import { hasProgressiveSkillResources } from './skill-package'

export type StageEngine = 'package_agent' | 'system_prompt' | 'legacy'
export const ENGINE_LABELS = { package_agent: '安装包 Agent', system_prompt: 'System Prompt', legacy: '旧版兼容模式' }

// The API only exposes persistedPackage to the enabled actor. The executor also rechecks the allowlist.
export function stageEngine(skill: WorkflowSkillDTO | null | undefined, stage: WorkflowStage,
  source: SkillSourceMode | undefined, manual: boolean): StageEngine {
  if (source === 'system_prompt') return 'system_prompt'
  if (manual && skill?.stage === stage && skill.persistedPackage && skill.skillPackage &&
      skill.packageOrigin !== 'generated' && skill.packageOrigin !== 'builtin' &&
      ['script_rewrite', 'asset_extraction', 'storyboard'].includes(stage) && hasProgressiveSkillResources(skill.skillPackage)) return 'package_agent'
  return 'legacy'
}

export function inspectRequiredReferences(instructions: string, files?: Record<string, string>) {
  const declared = new Set<string>()
  for (const sentence of instructions.split(/[。；;\n]/)) {
    if (!/必读|必须(?:先)?读取|强制(?:先)?读取|must read|required reading/i.test(sentence)) continue
    for (const match of sentence.matchAll(/references\/[\p{L}\p{N}._/-]+\.(?:md|txt|json|ya?ml|csv)\b/giu)) {
      declared.add(match[0])
    }
  }
  const all = [...declared]
  if (!files) return { required: all, missing: [] as string[], declared: all }
  const required: string[] = []
  const missing: string[] = []
  for (const refPath of all) {
    if (Object.hasOwn(files, refPath) && typeof files[refPath] === 'string' && files[refPath].trim().length > 0) {
      required.push(refPath)
    } else {
      missing.push(refPath)
    }
  }
  return { required, missing, declared: all }
}

export function requiredReferences(instructions: string, files?: Record<string, string>) {
  return inspectRequiredReferences(instructions, files).required
}
