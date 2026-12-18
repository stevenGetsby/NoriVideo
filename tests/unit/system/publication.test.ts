import { describe, it, expect, vi } from 'vitest'
import { scan, draft, publicNotice } from '@/lib/system/moderation'
import { visible, phaseAt, type Reader, type WindowState } from '@/lib/system/publication'
import { admission, assertAdmission, paused, availability } from '@/lib/system/maintenance'
const lookup = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: { opsAuditLog: { findFirst: lookup } } }))
const team: Reader = {
  id: 'member',
  accountLayer: 'team_member',
  billingOrigin: 'b2b_managed',
  workspaceOwnerId: 'a',
}
const user: Reader = { ...team, id: 'p', accountLayer: 'personal_user', billingOrigin: 'self_serve' }
const account: Reader = { ...team, id: 'a', accountLayer: 'team_admin', workspaceOwnerId: null }
const row = {
  title: '画布升级',
  body: '新增多图参考',
  id: 'abc',
  state: 'published',
  publishedAt: new Date(1000),
  audience: { group: 'team', ids: ['a'] },
  placements: ['log'],
  commit: 'hidden',
  operator: 'hidden',
  cost: 10,
}
const w: WindowState = { phase: 'drain', scope: 'video', lead: 1, start: 120000, end: 180000 }
describe('updates are opt-in', () => {
  it.each([
    '价格',
    '折扣',
    '打八折',
    '價格',
    '计费',
    '供应商',
    '成本加成',
    '销售倍率 1.58 倍',
    '采购价',
    '协 议\n价',
    '佣金',
    'ＧｉｔＨｕｂ',
    'a@example.com',
    'https://example.com',
    '10.1.2.3',
    'nori::openlux',
    'BOP-BOP',
    '数据库',
    '13800138000',
    'Token',
    '负责人备注',
    'api_key',
    '利\u200b润',
    '<img>',
    '密钥',
    '毛利',
    '定价',
    '售价',
    '分销',
    '折扣率',
    '内部版本',
    '上游',
  ])('blocks %s', (s) => expect(scan('体验优化', s)).toBe('blocked'))
  it('normalizes fields together', () => expect(scan('销售倍', '率调整')).toBe('blocked'))
  it('flags entitlements', () => expect(scan('活动', '新增会员权益')).toBe('review'))
  it('rejects missing audience, extra metadata, and empty channels', () => {
    const data = { title: row.title, body: row.body, audience: row.audience, placements: row.placements }
    expect(draft.safeParse(data).success).toBe(true)
    for (const delta of [
      { audience: undefined },
      { placements: [] },
      { audience: { group: 'team', ids: [] } },
      { commit: 'hidden' },
    ])
      expect(draft.safeParse({ ...data, ...delta }).success).toBe(false)
  })
  it('sends exactly the public fields', () =>
    expect(Object.keys(publicNotice(row, team)!)).toEqual(['id', 'title', 'body', 'publishedAt', 'placements']))
  it('denies cross-team, stale, malicious and unpublished rows', () => {
    for (const delta of [
      { state: 'withdrawn' },
      { state: 'approved' },
      { state: 'draft' },
      { publishedAt: null },
      { body: '销售倍率' },
      { audience: { group: 'team', ids: ['b'] } },
    ])
      expect(publicNotice({ ...row, ...delta }, team)).toBeNull()
  })
  it('checks identities independently', () => {
    expect(publicNotice(row, account)).toBeTruthy()
    expect(publicNotice(row, user)).toBeNull()
    expect(visible({ group: 'user', ids: ['p'] }, user)).toBe(true)
    expect(visible({ group: 'personal', ids: [] }, team)).toBe(false)
    expect(visible({ group: 'member', ids: [] }, account)).toBe(false)
  })
  it('schedules and expires', () =>
    expect([0, 60000, 120000, 180000].map((t) => phaseAt(w, t))).toEqual(['normal', 'notice', 'drain', 'normal']))
  it('gates only affected work', () => {
    expect(paused(w, '', 'image', 121000)).toBe(false)
    expect(paused(w, '', 'video', 121000)).toBe(true)
    expect(paused({ ...w, scope: 'workflow' }, '/api/batch-workflow/step', 'text', 121000)).toBe(true)
    expect(paused({ ...w, phase: 'offline' }, '', 'voice', 121000)).toBe(true)
  })
  it('blocks new HTTP submissions, preserves background work and omits internal state', async () => {
    const end = Date.now() + 60000
    lookup.mockResolvedValue({ id: 'internal', afterJson: { ...w, start: 1, end, private: 'never' } })
    expect(await availability()).toEqual({ phase: 'drain', scope: 'video', start: 1, end })
    await expect(admission.run({ path: '/api/generate' }, () => assertAdmission('video'))).rejects.toMatchObject({
      retryable: false,
    })
    await expect(assertAdmission('video')).resolves.toBeUndefined()
  })
  it('handles uppercase TASK_TYPE values and never caches allow across drain scopes', async () => {
    expect(paused(w, '', 'IMAGE_PANEL', 121000)).toBe(false)
    expect(paused(w, '', 'VOICE_LINE', 121000)).toBe(false)
    expect(paused(w, '', 'STORYBOARD_TEXT', 121000)).toBe(false)
    expect(paused(w, '', 'VIDEO_PANEL', 121000)).toBe(true)
    expect(paused({ ...w, scope: 'workflow' }, '/api/tasks', 'WORKFLOW_EXPORT', 121000)).toBe(true)
    const end = Date.now() + 60000
    lookup.mockResolvedValue({ id: 'wf_drain', afterJson: { ...w, scope: 'workflow', start: 1, end } })
    await admission.run({ path: '/api/generate' }, async () => {
      await expect(assertAdmission('IMAGE_PANEL')).resolves.toBeUndefined()
      await expect(assertAdmission('WORKFLOW_EXPORT')).rejects.toMatchObject({ retryable: false })
    })
  })
})
