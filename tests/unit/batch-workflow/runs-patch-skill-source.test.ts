import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const auth = vi.hoisted(() => ({
  requireUserAuth: vi.fn(),
  isErrorResponse: (value: unknown) => value instanceof Response,
}))
const access = vi.hoisted(() => ({
  getWorkspaceActor: vi.fn(),
  isProjectHiddenFromActor: vi.fn(async () => false),
  requireProjectReader: vi.fn(async () => ({})),
}))
const service = vi.hoisted(() => ({
  assertBatchRunPatchRevisionAndConcurrency: vi.fn(),
  deleteBatchRun: vi.fn(),
  getBatchRunById: vi.fn(),
  getBatchRunWithStatusSync: vi.fn(),
  updateBatchRun: vi.fn(),
  updateBatchRunModelConfig: vi.fn(),
  updateBatchRunStageConfig: vi.fn(),
  validateBatchRunModelConfigPatchInput: vi.fn(),
}))

vi.mock('@/lib/api-auth', () => auth)
vi.mock('@/lib/collaboration/access', () => access)
vi.mock('@/lib/batch-workflow/service', () => service)
vi.mock('@/lib/account/request-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/account/request-context')>()),
  setAccountActorContext: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { batchRun: { updateMany: vi.fn() }, task: { findFirst: vi.fn() } } }))

import { PATCH as runPATCH } from '@/app/api/batch-workflow/runs/[runId]/route'

const runRecord = {
  id: 'run-1',
  projectId: 'proj-1',
  createdById: 'u-1',
}

function patchRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/batch-workflow/runs/run-1', {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  auth.requireUserAuth.mockResolvedValue({
    session: { user: { id: 'u-1', role: 'owner', permissions: ['admin'] } },
  })
  access.getWorkspaceActor.mockReturnValue({ actorId: 'u-1', workspaceOwnerId: 'ws-1' })
  service.getBatchRunById.mockResolvedValue(runRecord)
  service.updateBatchRun.mockResolvedValue(runRecord)
  service.updateBatchRunStageConfig.mockResolvedValue(runRecord)
})

describe('PATCH /api/batch-workflow/runs/[runId] skillSource validation', () => {
  it('rejects invalid stageParams[stage].skillSource with 400 INVALID_PARAMS', async () => {
    const res = await runPATCH(
      patchRequest({ stageParams: { script_rewrite: { skillSource: 'arbitrary_mode' } } }),
      { params: Promise.resolve({ runId: 'run-1' }) },
    )
    expect(res.status).toBe(400)
    expect(service.updateBatchRun).not.toHaveBeenCalled()
  })

  it('rejects invalid stageConfigPatch.stageParams.skillSource with 400 INVALID_PARAMS', async () => {
    const res = await runPATCH(
      patchRequest({
        stageConfigPatch: {
          stage: 'storyboard',
          stageParams: { skillSource: 'bad_source' },
        },
      }),
      { params: Promise.resolve({ runId: 'run-1' }) },
    )
    expect(res.status).toBe(400)
    expect(service.updateBatchRunStageConfig).not.toHaveBeenCalled()
  })

  it('accepts valid skillSource values (skill_package and system_prompt)', async () => {
    const res1 = await runPATCH(
      patchRequest({ stageParams: { script_rewrite: { skillSource: 'system_prompt' } } }),
      { params: Promise.resolve({ runId: 'run-1' }) },
    )
    expect(res1.status).toBe(200)
    expect(service.updateBatchRun).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          stageParams: { script_rewrite: { skillSource: 'system_prompt' } },
        }),
      }),
    )

    const res2 = await runPATCH(
      patchRequest({
        stageConfigPatch: {
          stage: 'storyboard',
          stageParams: { skillSource: 'skill_package' },
        },
      }),
      { params: Promise.resolve({ runId: 'run-1' }) },
    )
    expect(res2.status).toBe(200)
    expect(service.updateBatchRunStageConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: 'storyboard',
        patch: { stageParams: { skillSource: 'skill_package' } },
      }),
    )
  })
})
