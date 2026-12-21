// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { RevisionControl, RewriteHistoryPanel } from '@/components/batch-workflow/RewriteRevisionControl'
import type { BatchItemDTO, RewrittenScriptArtifact } from '@/lib/batch-workflow/types'
import { archiveRewrite, stage3Reminder } from '@/lib/batch-workflow/rewrite-revision'
import { reviewKey, type RewriteReview } from '@/lib/batch-workflow/rewrite-review'
import { confirmAction } from '@/lib/ui/feedback'
vi.mock('@/lib/ui/feedback',()=>({ confirmAction:vi.fn() }))

it('keeps past reports visible and binds paid requests to selected issues and a frozen report',async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true})
  const host=document.createElement('div')
  const root=createRoot(host)
  const script={title:'晚饭', fullScriptText:'原稿内容',scenes:[{sceneIndex:1,dialogue:'请吃饭',visualAction:'端起碗。',durationSec:5}]} as RewrittenScriptArtifact
  const input=reviewKey('source',script)
  const report={ input, createdAt:'2026-01-01', issues:[], edits:[], checks:[{rule:'FD06',scenes:[1],result:'issue',evidence:'碗的位置有变化'},{rule:'FD05',scenes:[1],result:'pass',evidence:'方向一致'}] } as unknown as RewriteReview
  const item={revision:2, inputPayload:{pastedScript:'source'},stageStates:{script_rewrite:{executionEngine:'package_agent',costCny:0.2061,usage:{calls:1}}},stageOutputs:{script_rewrite:script,rewriteReview:report}} as unknown as BatchItemDTO
  item.stageOutputs.rewriteHistory=archiveRewrite(item,'复核')
  item.revision=3
  item.stageOutputs.rewriteHistory=archiveRewrite(item,'保存')
  expect(item.stageOutputs.rewriteHistory[1].script).toBeUndefined()
  expect(stage3Reminder(item,script)).toContain('1 项问题')
  expect(stage3Reminder(item,{...script,title:'新稿'})).toContain('稿件已变更')
  const onRevise=vi.fn(),onApply=vi.fn()
  try {
    await act(async()=>root.render(<><RevisionControl item={item} report={report} disabled={false} onRevise={onRevise} onApply={onApply}/><RewriteHistoryPanel item={item} saved={script}/></>))
    expect(host.textContent).toContain('原稿内容')
    expect(host.textContent).toContain('¥0.4122')
    expect(host.querySelectorAll('input')).toHaveLength(1)
    const button=host.querySelector('button')!
    expect(button.disabled).toBe(false)
    await act(async()=>host.querySelector('input')!.click())
    expect(button.disabled).toBe(true)
    await act(async()=>host.querySelector('input')!.click())
    vi.mocked(confirmAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await act(async()=>button.click())
    expect(onRevise).not.toHaveBeenCalled()
    await act(async()=>button.click())
    expect(onRevise).toHaveBeenCalledWith({review:report.createdAt,rules:['FD06'],limit:2})
    expect(onApply).not.toHaveBeenCalled()
  } finally {await act(async()=>root.unmount())}
})
