// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { formatRewrittenScriptSegments, type BatchItemDTO, type RewrittenScriptArtifact } from '@/lib/batch-workflow/types'
import { reviewKey } from '@/lib/batch-workflow/rewrite-review'
import { Stage2ScriptRewriteView } from '@/components/batch-workflow/stages/Stage2ScriptRewriteView'
import { confirmAction } from '@/lib/ui/feedback'
vi.mock('@/lib/ui/feedback', () => ({ confirmAction: vi.fn() }))

it('requires confirmation for review, applies only selected edits to the local S2 draft and preserves unselected fields', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const source = '母亲第一次看见桌上那张字条。'
  const scenes = [1, 2].map(sceneIndex => ({ sceneIndex, location: '仓库', beat: '开场', visualAction: '走进门。', dialogue: '甲：我来了。', durationSec: 10 }))
  const saved: RewrittenScriptArtifact = {
    title: '新稿', scenes, characters: [], changeHighlights: [], estimatedDurationSec: 20,
    styleTag: '', rewriteSummary: '', hookLine3s: '',
    conflictArc: { hook: '', escalation: '', twistOrReveal: '', climaxOrDemo: '', ctaOrEnding: '' },
    fullScriptText: formatRewrittenScriptSegments({ scenes, fullScriptText: '' }),
  }
  const input = reviewKey(source, saved)
  const original = { fullScriptText: source, beats: [], characters: [], props: [], locations: [] }
  const item = { id: 'i', inputPayload: {}, stageStates: { script_rewrite: { status: 'waiting_review', executionEngine: 'package_agent' } },
    stageOutputs: { script_analysis: original, script_rewrite: saved, rewriteReview: { input, paths: [], checks: [], issues: [], edits: scenes.map(s => ({
      scene: s.sceneIndex, field: 'visualAction', before: s.visualAction, after: '捧着蛋糕走进门。', reason: '交代蛋糕来源',
    })) } } } as unknown as BatchItemDTO
  const onRunStage = vi.fn(), onSaveDraft = vi.fn(), onApproveAndNext = vi.fn().mockResolvedValue(false)
  let getDraft: (() => RewrittenScriptArtifact | null) | null = null
  try {
    await act(async () => root.render(<Stage2ScriptRewriteView item={item} originalArtifact={item.stageOutputs.script_analysis!} artifact={saved}
      isTrialView={false} stageState={item.stageStates.script_rewrite} running={false} saving={false} canReviewSaved canManageSkills={false}
      onRunStage={onRunStage} onSaveDraft={onSaveDraft} onJumpToStage1={vi.fn()} onApproveAndNext={onApproveAndNext} onRegisterGetDraft={fn => { getDraft = fn }} />))
    const [review, apply] = host.querySelectorAll<HTMLButtonElement>('.wf-review-action button')
    vi.mocked(confirmAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await act(async () => review.click())
    expect(onRunStage).not.toHaveBeenCalled()
    await act(async () => review.click())
    expect(onRunStage).toHaveBeenCalledWith({ reviewSavedRewrite: input }, true)
    await act(async () => host.querySelector<HTMLInputElement>('.wf-rewrite-review input')!.click())
    await act(async () => apply.click())
    const draft = getDraft!()!
    expect(draft.scenes[0]).toEqual({ ...scenes[0], visualAction: '捧着蛋糕走进门。' })
    expect(draft.scenes[1]).toEqual(scenes[1])
    expect(draft.fullScriptText).toContain('捧着蛋糕走进门。')
    expect(saved.fullScriptText).not.toContain('蛋糕')
    expect(onSaveDraft).not.toHaveBeenCalled()
    expect(review.disabled).toBe(true)
    await act(async () => Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.includes('确认并进入资产出图'))!.click())
    expect(onApproveAndNext).toHaveBeenCalledTimes(1)
    expect(getDraft!()!.scenes[0].visualAction).toBe('捧着蛋糕走进门。')
    expect(review.disabled).toBe(true)
    expect(host.textContent).not.toContain('保存失败')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
