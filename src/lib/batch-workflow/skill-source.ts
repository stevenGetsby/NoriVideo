import type { SkillSourceMode, WorkflowSkillDTO, WorkflowStage, WorkflowStageParamsMap } from './types'

export const SKILL_STEPS = ['script_analysis', 'script_rewrite', 'asset_extraction', 'storyboard'] as const
export const STEP_SKILL_LABELS = {
  script_analysis: '视频反推',
  script_rewrite: '剧本改编',
  asset_extraction: '资产提取',
  storyboard: '分镜设计',
}
export function newSkillPreferences(skillSource: SkillSourceMode): WorkflowStageParamsMap {
  return Object.fromEntries(SKILL_STEPS.map((stage) => [stage, { skillSource }]))
}
export function stageSource(params: WorkflowStageParamsMap | undefined, stage: WorkflowStage) {
  if (stage === 'video_gen') return undefined
  const value = params?.[stage]?.skillSource
  return value === 'system_prompt' || value === 'skill_package' ? value : undefined
}
export function selectSkillSource(skill: WorkflowSkillDTO | null, source?: SkillSourceMode) {
  if (!skill || !source || skill.stage === 'video_gen') return skill
  if (source === 'system_prompt')
    return { ...skill, executionSource: source, skillPackage: null, persistedPackage: false }
  return { ...skill, executionSource: source }
}
