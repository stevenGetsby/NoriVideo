import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/service-records/route'

const overview = vi.hoisted(() => vi.fn(async () => ({ report: { truncated: true, records: [] } })))
vi.mock('@/lib/api-auth', () => ({
  requireUserAuth: async () => ({ session: { user: { id: 'team', actorId: 'member', role: 'writer' } } }),
  isErrorResponse: () => false,
}))
vi.mock('@/lib/workspace/service-records', () => ({ buildServiceRecordsOverview: overview }))
beforeEach(() => { overview.mockClear() })
const request = (query: string) => GET(new NextRequest(`http://localhost/api/service-records?${query}`), { params: Promise.resolve({}) })

it('retains member scope and returns the truncation flag when all dates are requested', async () => {
  const response = await request('from=&to=')
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ report: { truncated: true, records: [] } })
  expect(overview).toHaveBeenCalledWith('team', expect.objectContaining({ actorId: 'member', reportPeriod: {}, session: expect.objectContaining({ user: expect.objectContaining({ actorId: 'member' }) }) }))
})

it.each(['from=2026-02-29', 'from=2026-12-20&to=2026-12-19', 'to=not-a-date'])('rejects invalid dates before querying the report (%s)', async query => {
  const response = await request(query)
  expect(response.status).toBe(400)
  expect(overview).not.toHaveBeenCalled()
})
