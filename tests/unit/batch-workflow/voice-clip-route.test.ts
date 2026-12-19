import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const auth = vi.hoisted(() => vi.fn())
const run = vi.hoisted(() => vi.fn())
const hidden = vi.hoisted(() => vi.fn())
const extract = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-auth', () => ({ requireUserAuth: auth, isErrorResponse: (v: unknown) => v instanceof Response }))
vi.mock('@/lib/collaboration/access', () => ({ getWorkspaceActor: () => ({ actorId: 'member', workspaceOwnerId: 'owner' }), isProjectHiddenFromActor: hidden }))
vi.mock('@/lib/account/request-context', async (original) => ({ ...await original<typeof import('@/lib/account/request-context')>(), setAccountActorContext: vi.fn() }))
vi.mock('@/lib/batch-workflow/service', () => ({ getBatchRunById: run }))
vi.mock('@/lib/batch-workflow/voice-clips', async (original) => ({
  ...await original<typeof import('@/lib/batch-workflow/voice-clips')>(), extractWorkflowVoiceClip: extract,
}))
import { POST } from '@/app/api/batch-workflow/runs/[runId]/items/[itemId]/voice-clips/route'
const body = { shotId: 'shot', takeIndex: 1, taskId: 'task', startSec: 0, endSec: 5, expectedRevision: 3 }
function post(payload: unknown = body) {
  return POST(new NextRequest('http://localhost/api/batch-workflow/runs/run/items/item/voice-clips', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }), { params: Promise.resolve({ runId: 'run', itemId: 'item' }) })
}
beforeEach(() => {
  vi.clearAllMocks()
  auth.mockResolvedValue({ session: { user: { id: 'member', role: 'member', permissions: [] } } })
  run.mockResolvedValue({ id: 'run', projectId: 'project' })
  hidden.mockResolvedValue(false)
  extract.mockResolvedValue({ materialId: 'voice', url: '/media/voice', title: 'clip', durationSeconds: 5 })
})
it('uses workspace ownership and project access before extracting', async () => {
  expect((await post()).status).toBe(200)
  expect(run).toHaveBeenCalledWith({ workspaceOwnerId: 'owner', runId: 'run', includeItems: false })
  expect(extract).toHaveBeenCalledWith({ ...body, runId: 'run', itemId: 'item', workspaceOwnerId: 'owner', actorId: 'member' })
})
it('rejects unauthenticated, foreign and hidden projects without processing media', async () => {
  auth.mockResolvedValueOnce(new Response(null, { status: 401 }))
  expect((await post()).status).toBe(401)
  run.mockResolvedValueOnce(null)
  expect((await post()).status).toBe(404)
  hidden.mockResolvedValueOnce(true)
  expect((await post()).status).toBe(403)
  expect(extract).not.toHaveBeenCalled()
})
it('rejects malformed input before extraction and returns revision conflicts', async () => {
  expect((await post({ ...body, endSec: -1 })).status).toBe(400)
  expect(extract).not.toHaveBeenCalled()
  const { ApiError } = await import('@/lib/api-errors')
  extract.mockRejectedValueOnce(new ApiError('STALE_REVISION'))
  expect((await post()).status).toBe(409)
})
