import { describe, it, vi, expect, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/admin/services/bopbop/sync-pricing/route'
const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), auth: vi.fn(), sync: vi.fn(), get: vi.fn() }))
vi.mock('@/lib/api-auth', () => ({
  requireSuperAdminAuth: mocks.auth,
  isErrorResponse: (x: unknown) => x instanceof Response,
}))
vi.mock('@/lib/api-errors', () => ({ apiHandler: (fn: unknown) => fn, ApiError: Error }))
vi.mock('@/lib/prisma', () => ({ prisma: { task: { findFirst: mocks.findFirst } } }))
vi.mock('@/lib/platform-services', () => ({ getPlatformServiceConfigResponse: () => ({ models: [] }) }))
vi.mock('@/lib/platform-services/route-pricing-summary', () => ({ buildRuntimeModelSummariesMap: () => ({}) }))
vi.mock('@/lib/logging/core', () => ({ logInfo: vi.fn() }))
vi.mock('@/lib/providers/bopbop/pricing-sync', () => ({
  syncBop: mocks.sync,
  bopGet: mocks.get,
  bopReport: () => null,
}))
const id = 'task_abcdefghij'
const req = (action: string) => ({ json: async () => ({ action, id }) }) as NextRequest
const call = async (action: string) => (POST as unknown as (r: NextRequest) => Promise<Response>)(req(action))
describe('BOPBOP admin routes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.auth.mockResolvedValue({ session: { user: { id: 'admin' } } })
    mocks.findFirst.mockResolvedValue({
      id: 'local',
      externalId: 'BOPBOP:VIDEO:a:b:' + id,
      errorMessage: '本地失败原因',
    })
  })
  it('rejects unauthorized users before looking up data or sending any requests', async () => {
    mocks.auth.mockResolvedValue(new Response(null, { status: 403 }))
    expect((await (GET as unknown as () => Promise<Response>)()).status).toBe(403)
    for (const action of ['sync', 'inspect']) expect((await call(action)).status).toBe(403)
    expect(mocks.findFirst).not.toHaveBeenCalled()
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.sync).not.toHaveBeenCalled()
  })
  it('updates price summaries on explicit sync', async () => {
    mocks.sync.mockResolvedValue({ warnings: [], prices: {} })
    expect((await (await call('sync')).json()).report.prices).toEqual({})
    expect(mocks.sync).toHaveBeenCalledWith(true)
  })
  it('preserves provider detail and separates the two request IDs', async () => {
    mocks.get.mockResolvedValue({
      data: {
        id,
        status: 'failed',
        request_id: 'submit',
        error: { code: 'generation_failed', message: '参考视频时长不符合要求' },
      },
      requestId: 'query',
    })
    expect(await (await call('inspect')).json()).toMatchObject({
      message: '参考视频时长不符合要求',
      live: true,
      requestId: 'submit',
      queryId: 'query',
    })
    expect(mocks.get).toHaveBeenCalledWith('videos/' + id)
  })
  it('falls back to stored detail if the task is no longer available', async () => {
    mocks.get.mockRejectedValue(new Error('no response'))
    expect(await (await call('inspect')).json()).toMatchObject({ message: '本地失败原因', live: false })
  })
})
