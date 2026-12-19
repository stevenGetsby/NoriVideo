import { expect, it } from 'vitest'
import { getStaleBannerModel } from '@/components/batch-workflow/workflow-client-utils'
import type { BatchItemDTO, WorkflowSkillDTO, WorkflowStage } from '@/lib/batch-workflow/types'

function banner(stage: WorkflowStage, status: string, sourceMode?: string, member = false) {
  const skill = { id: 'bound', slug: 'analysis', version: 2, name: '分析' } as WorkflowSkillDTO
  const item = {
    id: 'item',
    inputPayload: { skipVideoAnalysis: true },
    stageStates: { [stage]: { status, skillId: skill.id, skillSlug: skill.slug, skillVersion: 1 } },
    stageOutputs: { [stage]: { sourceMode, fullScriptText: '原稿', scenes: [{}], items: [{}], shots: [{}] } },
  } as unknown as BatchItemDTO
  return getStaleBannerModel({ activeStage: stage, item, activeStageSkill: skill, storyboardSkill: skill,
    dismissedKeys: new Set(), canManageSkills: !member })
}

it.each([false, true])('ignores imported S1 placeholder versions for member=%s', (member) => {
  expect(banner('script_analysis', 'completed', 'pasted_script', member)).toBeNull()
  expect(banner('script_analysis', 'completed', undefined, member)).toBeNull()
  expect(banner('script_analysis', 'completed', 'video_analysis', member)?.mode).toBe('stage_skill_updated')
})

it.each(['script_rewrite', 'asset_extraction', 'storyboard'] as const)('only compares executed %s results', (stage) => {
  expect(banner(stage, 'skipped')).toBeNull()
  expect(banner(stage, 'pending')).toBeNull()
  expect(banner(stage, 'approved')?.headline).toContain('Skill 已更新')
})
