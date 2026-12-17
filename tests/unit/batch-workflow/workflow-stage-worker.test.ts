import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import { TASK_TYPE, type TaskJobData } from '@/lib/task/types'

const runBatchItemStageMock = vi.hoisted(() => vi.fn())
const reportTaskProgressMock = vi.hoisted(() => vi.fn(async () => undefined))
const activeMock = vi.hoisted(() => vi.fn(async () => true))
vi.mock('@/lib/task/service', () => ({ isTaskActive: activeMock }))
const flushMock = vi.hoisted(() => vi.fn(async () => undefined))
const callbacksMock = vi.hoisted(() => vi.fn(() => ({ flush: flushMock })))

vi.mock('@/lib/batch-workflow/executor', () => ({ runBatchItemStage: runBatchItemStageMock }))
vi.mock('@/lib/workers/shared', () => ({ reportTaskProgress: reportTaskProgressMock }))
vi.mock('@/lib/workers/handlers/llm-stream', () => ({
  createWorkerLLMStreamContext: vi.fn(() => ({ streamRunId: 'stream-1', nextSeqByStepLane: {} })),
  createWorkerLLMStreamCallbacks: callbacksMock,
}))
vi.mock('@/lib/llm-observe/internal-stream-context', () => ({
  withInternalLLMStreamCallbacks: vi.fn(async (_callbacks, run: () => Promise<unknown>) => await run()),
}))

import { handleBatchWorkflowStageTask } from '@/lib/workers/handlers/batch-workflow'

function buildJob(payload?: Record<string, unknown>): Job<TaskJobData> {
  return {
    data: {
      taskId: 'task-1',
      type: TASK_TYPE.WORKFLOW_STAGE_RUN,
      locale: 'zh',
      projectId: 'project-1',
      targetType: 'BatchItem',
      targetId: 'item-1',
      userId: 'workspace-owner-1',
      payload: payload ?? {
        batchRunId: 'run-1',
        executionKey: 'execution-1',
        actorId: 'member-1',
        stage: 'script_rewrite',
        stageParamsOverride: { temperature: 0.3 },
      },
    },
  } as Job<TaskJobData>
}

function result(outcome: string, overrides: Record<string, unknown> = {}) {
  return {
    item: {
      id: 'item-1',
      errorMessage: null,
      stageStates: { script_rewrite: { status: 'waiting_review', qcStatus: 'passed' } },
      ...overrides,
    },
    run: { id: 'run-1' },
    stage: 'script_rewrite',
    outcome,
  }
}

describe('handleBatchWorkflowStageTask', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps a committed Agent result after a late stream failure but honors cancellation', async () => {
    const job = buildJob({ batchRunId: 'run-1', executionKey: 'execution-1', stage: 'script_rewrite', stageParamsOverride: { packageAgentV2: { id: 'a' } } })
    runBatchItemStageMock.mockResolvedValue(result('waiting_review'))
    flushMock.mockRejectedValueOnce(new Error('Task terminated during worker_llm_stream'))
    await expect(handleBatchWorkflowStageTask(job)).resolves.toMatchObject({ outcome: 'waiting_review' })
    expect(callbacksMock).toHaveBeenCalledWith(job, expect.anything(), undefined, { progressOnly: true, packageProgress: expect.any(Function) })
    expect(runBatchItemStageMock).toHaveBeenCalledTimes(1)
    activeMock.mockResolvedValueOnce(false)
    flushMock.mockRejectedValueOnce(new Error('cancelled'))
    await expect(handleBatchWorkflowStageTask(job)).rejects.toThrow('cancelled')
  })

  it('reports completed storyboard chunks without going backwards as new requests start',async()=>{
    const job=buildJob({batchRunId:'run-1',executionKey:'exec',stage:'storyboard',stageParamsOverride:{packageAgentV2:{id:'a'}}})
    runBatchItemStageMock.mockImplementationOnce(async({onPackageRequest,onChunk})=>{
      for (const n of [2,1]) {await onPackageRequest(`storyboard.chunk_${n}`,n,8);await onChunk(n,2)}
      return result('waiting_review',{stageStates:{storyboard:{status:'waiting_review'}}})
    })
    await handleBatchWorkflowStageTask(job)
    const progress=reportTaskProgressMock.mock.calls as unknown as [unknown,number,{message?:string}][]
    expect(progress.map(p=>p[1])).toEqual(progress.map(p=>p[1]).sort((a,b)=>a-b))
    expect(progress.map(p=>p[2]?.message)).toContain('分镜已完成 2/2 段')
  })

  it('restores workspace owner and actor from the trusted task data', async () => {
    runBatchItemStageMock.mockResolvedValue(result('waiting_review'))
    const job = buildJob()
    await expect(handleBatchWorkflowStageTask(job)).resolves.toMatchObject({
      itemId: 'item-1',
      batchRunId: 'run-1',
      outcome: 'waiting_review',
    })
    expect(runBatchItemStageMock).toHaveBeenCalledWith(expect.objectContaining({
      workspaceOwnerId: 'workspace-owner-1',
      actorId: 'member-1',
      itemId: 'item-1',
      executionKey: 'execution-1',
      taskId: 'task-1',
      stageParamsOverride: { temperature: 0.3 },
    }))
    expect(flushMock).toHaveBeenCalledTimes(1)
    expect(reportTaskProgressMock).toHaveBeenLastCalledWith(job, 100, expect.objectContaining({
      stage: 'batch_workflow_stage_finished',
      outcome: 'waiting_review',
    }))
  })

  it('resolves subaccount actorId from payload.meta.quotaUserId when top-level actorId is absent', async () => {
    runBatchItemStageMock.mockResolvedValue(result('waiting_review'))
    const job = buildJob({
      batchRunId: 'run-1',
      executionKey: 'execution-2',
      stage: 'storyboard',
      meta: { quotaUserId: 'sub-quota-1' },
    })
    await expect(handleBatchWorkflowStageTask(job)).resolves.toMatchObject({
      itemId: 'item-1',
      batchRunId: 'run-1',
      outcome: 'waiting_review',
    })
    expect(runBatchItemStageMock).toHaveBeenCalledWith(expect.objectContaining({
      workspaceOwnerId: 'workspace-owner-1',
      actorId: 'sub-quota-1',
    }))
  })

  it('treats a duplicate execution as skipped without throwing or writing results', async () => {
    runBatchItemStageMock.mockResolvedValue(result('skipped'))
    const job = buildJob()
    await expect(handleBatchWorkflowStageTask(job)).resolves.toEqual({
      itemId: 'item-1', batchRunId: 'run-1', stage: 'script_rewrite', outcome: 'skipped',
    })
    expect(reportTaskProgressMock).toHaveBeenCalledTimes(2)
    expect(reportTaskProgressMock).toHaveBeenLastCalledWith(job, 100, expect.objectContaining({
      stage: 'batch_workflow_stage_skipped', executionKey: 'execution-1',
    }))
  })

  it('reports the real package phase and keeps the failure visible even while an earlier artifact is reviewable',async()=>{
    const job=buildJob({batchRunId:'run-1',stage:'script_rewrite',executionKey:'x',stageParamsOverride:{packageAgentV2:{}}})
    runBatchItemStageMock.mockImplementationOnce(async ({onPackageRequest})=>{
      await onPackageRequest('batch-workflow.script_rewrite.g1_1',1,16)
      await onPackageRequest('batch-workflow.script_rewrite.bible',2,16)
      return {...result('failed'),attemptError:'outline is invalid'}
    })
    await expect(handleBatchWorkflowStageTask(job)).rejects.toThrow('outline is invalid')
    expect(reportTaskProgressMock).toHaveBeenLastCalledWith(job,32,expect.objectContaining({stepTitle:'编制总纲'}))
  })

  it('maps QC failures to QC_FAILED and forwards qc report details', async () => {
    const qcReport = {
      status: 'failed',
      violations: [{ rule: 'requiredKeywords', message: '缺少必需关键词「爆款」。', path: 'scenes' }],
      retryCount: 1,
      checkedAt: '2026-11-29T00:00:00.000Z',
    }
    runBatchItemStageMock.mockResolvedValue(result('failed', {
      errorMessage: '质检未通过：缺少必需关键词',
      stageStates: { script_rewrite: { status: 'failed', qcStatus: 'failed', qcReport } },
    }))
    await expect(handleBatchWorkflowStageTask(buildJob())).rejects.toMatchObject({
      code: 'QC_FAILED',
      message: '质检未通过：缺少必需关键词',
      details: expect.objectContaining({ qc: qcReport }),
    })
  })

  it('maps model resolution failures to MODEL_UNAVAILABLE', async () => {
    runBatchItemStageMock.mockResolvedValue(result('failed', {
      errorMessage: '无法解析文本模型（gpt-test），请检查后台模型路由与 API Key 配置',
      stageStates: { script_rewrite: { status: 'failed', qcStatus: undefined } },
    }))
    await expect(handleBatchWorkflowStageTask(buildJob())).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' })
  })

  it('maps other stage failures to EXTERNAL_ERROR', async () => {
    runBatchItemStageMock.mockResolvedValue(result('failed', {
      errorMessage: '网络连接中断',
      stageStates: { script_rewrite: { status: 'failed', qcStatus: undefined } },
    }))
    await expect(handleBatchWorkflowStageTask(buildJob())).rejects.toMatchObject({ code: 'EXTERNAL_ERROR' })
  })

  it.each([
    ['batchRunId', { executionKey: 'execution-1', stage: 'script_rewrite' }],
    ['executionKey', { batchRunId: 'run-1', stage: 'script_rewrite' }],
    ['stage', { batchRunId: 'run-1', executionKey: 'execution-1' }],
  ])('rejects a missing %s as INVALID_PARAMS', async (_name, payload) => {
    await expect(handleBatchWorkflowStageTask(buildJob(payload))).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
    expect(runBatchItemStageMock).not.toHaveBeenCalled()
  })
})
