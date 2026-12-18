import type { Job } from 'bullmq'
import { describe, expect, it, vi } from 'vitest'
import type { TaskJobData } from '@/lib/task/types'
const events = vi.hoisted(() => ({ reportTaskProgress: vi.fn(), reportTaskStreamChunk: vi.fn() }))
vi.mock('@/lib/task/service', () => ({ isTaskActive: vi.fn(async () => true) }))
vi.mock('@/lib/workers/shared', () => events)
vi.mock('@/lib/workers/utils', () => ({ assertTaskActive: vi.fn() }))
import { createWorkerLLMStreamCallbacks, createWorkerLLMStreamContext } from '@/lib/workers/handlers/llm-stream'

describe('workflow Agent progress', () => {
  it('does not enqueue per-token writes during a large rewrite, but keeps completion and ordinary streaming', async () => {
    const job = { data: { taskId: 't' } } as Job<TaskJobData>
    const context = createWorkerLLMStreamContext(job)
    const agent = createWorkerLLMStreamCallbacks(job, context, undefined, { progressOnly: true })
    agent.onStage?.({ stage: 'submit' })
    for (let i = 0; i < 46402; i++) agent.onChunk?.({ kind: 'text', delta: '字', seq: i })
    agent.onComplete?.('稿件')
    await agent.flush()
    expect(events.reportTaskProgress).toHaveBeenCalledTimes(2)
    expect(events.reportTaskStreamChunk).not.toHaveBeenCalled()
    const legacy = createWorkerLLMStreamCallbacks(job, context)
    legacy.onChunk?.({ kind: 'text', delta: '字'.repeat(256), seq: 1 })
    await legacy.flush()
    expect(events.reportTaskStreamChunk).toHaveBeenCalledTimes(2)
  })
  it('still stops a cancelled generation during streaming', async () => {
    const job = { data: { taskId: 't' } } as Job<TaskJobData>
    const agent = createWorkerLLMStreamCallbacks(job, createWorkerLLMStreamContext(job), { isActive: async () => false }, { progressOnly: true })
    agent.onChunk?.({ kind: 'text', delta: '字', seq: 1 })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(() => agent.onChunk?.({ kind: 'text', delta: '字', seq: 2 })).toThrow('worker_llm_stream_probe')
  })
})
