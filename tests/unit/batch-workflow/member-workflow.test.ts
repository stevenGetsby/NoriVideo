import { describe, expect, it } from 'vitest'
import {
  getStaleBannerModel, mergeBatchRunWithRevisionGuard, stageSkillOverride, syncWorkflowSelection, withExpectedRevision,
} from '@/components/batch-workflow/workflow-client-utils'
import type { BatchItemDTO, BatchRunDTO, WorkflowSkillDTO } from '@/lib/batch-workflow/types'

function item(id: string, revision: number) {
  return { id, revision, stageOutputs: { script_analysis: { fullScriptText: '稿件' } },
    stageStates: { script_analysis: { skillId: 'old', skillSlug: 'analysis', skillVersion: 1 } },
  } as BatchItemDTO
}

describe('member workflow requests', () => {
  it('uses the bound S1 skill for members and preserves explicit admin overrides', () => {
    const params = { activeStage: 'script_analysis' as const, item: item('a', 2), dismissedKeys: new Set<string>(),
      activeStageSkill: { id: 'new', slug: 'analysis', version: 2 } as WorkflowSkillDTO, storyboardSkill: null }
    const member = getStaleBannerModel({ ...params, canManageSkills: false })
    expect(member?.primaryLabel).toBe('按当前配方重新生成')
    expect(member?.targetSkillId).toBeUndefined()
    expect(stageSkillOverride(false, 'new')).toEqual({})
    const admin = getStaleBannerModel({ ...params, canManageSkills: true })
    expect(stageSkillOverride(true, admin?.targetSkillId)).toEqual({ skillIdOverride: 'new' })
    expect(stageSkillOverride(true, null)).toEqual({})
  })

  it.each(['script_rewrite', 'asset_extraction', 'storyboard', 'generate'])('uses the accepted revision immediately for %s', stage => {
    const id = { current: 'a' }
    const revision = { current: item('a', 4) }
    const run = (n: number) => ({ id: 'run', items: [item('b', 77), item('a', n)] } as BatchRunDTO)
    const approved = mergeBatchRunWithRevisionGuard(run(4), run(5))
    syncWorkflowSelection(approved.items!, 'a', id, revision)
    expect(withExpectedRevision({ stage }, revision.current)).toEqual({ stage, expectedRevision: 5 })
    const late = mergeBatchRunWithRevisionGuard(approved, run(4))
    syncWorkflowSelection(late.items!, undefined, id, revision)
    expect(revision.current.revision).toBe(5)
    syncWorkflowSelection(late.items!, 'b', id, revision)
    expect(revision.current.id).toBe('b')
    expect(syncWorkflowSelection([], undefined, id, revision)).toBeNull()
    expect(revision.current).toBeNull()
  })
})
