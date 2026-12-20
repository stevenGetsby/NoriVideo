// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { FrameServiceRecordsDashboard } from '@/components/workspace/FrameServiceRecordsDashboard'
import { InviteRow } from '@/components/team/InviteRow'
import { presetDates, reportDate, reportPeriod } from '@/lib/workspace/report-period'

const api = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-fetch', () => ({ apiFetch: api }))
let root: Root
let host: HTMLDivElement
beforeEach(() => {
  api.mockReset()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  host.remove()
})
function button(label: string) {
  const entry = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes(label))
  if (!entry) throw Error(`Missing ${label}`)
  return entry
}

it('groups and filters on Shanghai midnight, even across a local month boundary', () => {
  const now = new Date('2025-12-31T16:00:00Z')
  expect(reportDate(now)).toBe('2026-01-01')
  expect(presetDates('month', now)).toEqual({ start: '2026-01-01', end: '2026-01-01' })
  expect(presetDates('yesterday', now)).toEqual({ start: '2025-12-31', end: '2025-12-31' })
  expect(reportPeriod('', '')).toEqual({})
  expect(reportPeriod('2025-02-29', '')).toBeNull()
  expect(reportPeriod('2026-02-02', '2026-02-01')).toBeNull()
})

it('blocks partial CSV, re-queries all dates, and unlocks only a complete response', async () => {
  const data = (truncated: boolean) => ({ ok: true, json: async () => ({ report: {
    truncated, options: { works: [], projects: [], accounts: [], services: [], models: [] },
    records: [{ id: '1', accountId: 'member', accountName: '示例', accountRole: '创作成员', serviceType: 'image',
      operation: 'generate-image', modelKey: 'm', modelName: 'Example', projectName: '作品', status: 'success',
      points: 10, units: 1, inputTokens: 0, outputTokens: 0, createdAt: new Date().toISOString() }],
  } }) })
  api.mockResolvedValueOnce(data(true)).mockResolvedValueOnce(data(false))
  await act(async () => root.render(<FrameServiceRecordsDashboard />))
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('部分数据')
  expect(button('导出表格').disabled).toBe(true)
  await act(async () => button('不限').click())
  expect(api.mock.calls.at(-1)?.[0]).toContain('from=&to=')
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(button('导出表格').disabled).toBe(false)
})

it('expires an open invitation exactly at the deadline and removes copy actions', async () => {
  vi.useFakeTimers()
  const now = Date.now()
  await act(async () => root.render(<InviteRow row={{ id:'1', code:'T1234567', displayCode:'T1234567', label:'Test',
    expiresAt:new Date(now + 1000).toISOString(), expired:false, maxUses:1, usedCount:0, status:'active',
    dailyPointLimit:null, defaultPointMode:'allocated' }} locale="zh" reload={vi.fn()} setConfirming={vi.fn()} />))
  await act(async () => { vi.advanceTimersByTime(999) })
  expect(button('复制码').disabled).toBe(false)
  await act(async () => { vi.advanceTimersByTime(1) })
  expect(host.textContent).toContain('已过期')
  expect(host.textContent).not.toContain('复制码')
})
