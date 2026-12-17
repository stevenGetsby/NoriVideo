import { describe, expect, it, vi } from 'vitest'
import type { CreditGrantBucket } from '@prisma/client'
import { creditOrigin, readAdjustment } from '@/lib/billing/personal-adjustments'
import { invitePath } from '@/lib/invites/channel-report'
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
const lot = {
  userId: 'u',
  sourceId: 'boss',
  id: 'lot',
  sourceType: 'admin_grant',
  initialPoints: 500,
} as unknown as CreditGrantBucket
const entry = { type: 'recharge', amount: 5, externalOrderId: null, operatorId: 'boss', idempotencyKey: 'op' }
const request = { idempotencyKey: 'request_12345678', note: '退回误发积分', bucketId: 'lot', reclaimPoints: 2.1234 }

describe('Personal adjustments', () => {
  it('keeps purchases and membership protected despite lookalike transactions', () => {
    for (const sourceType of ['credit_pack', 'subscription_cycle'])
      expect(creditOrigin({ ...lot, sourceType }, entry)).toContain('受保护')
    expect(creditOrigin(lot, { ...entry, externalOrderId: 'paid' })).toBeNull()
  })
  it('requires a verified operator or an exact redemption trail', () => {
    expect(creditOrigin(lot, entry)).toBe('管理员发放')
    expect(creditOrigin(lot, { ...entry, operatorId: null })).toBeNull()
    expect(creditOrigin(lot, { ...entry, amount: 4 })).toBeNull()
    const code = { id: 'r', userId: 'u', bucketId: 'lot', code: 'TEST', pointsGranted: 500 }
    const credit = { ...entry, idempotencyKey: 'redeem_code:r', operatorId: null }
    expect(creditOrigin({ ...lot, sourceId: 'r' }, credit, code)).toBe('兑换码')
    expect(creditOrigin({ ...lot, sourceId: 'r' }, credit, { ...code, userId: 'other' })).toBeNull()
    expect(creditOrigin(lot, credit)).toBeNull()
  })
  it('takes fractional points only for a specific reclaim', () => {
    expect(readAdjustment(request).points).toBe(2.1234)
    expect(readAdjustment({ ...request, bucketId: undefined, reclaimPoints: undefined, grantPoints: 1 }).action).toBe(
      'personal_grant',
    )
  })
  it.each([
    { note: ' ' },
    { bucketId: '' },
    { reclaimPoints: 0 },
    { reclaimPoints: 0.00001 },
    { reclaimPoints: -2 },
    { reclaimPoints: NaN },
    { reclaimPoints: '1' },
    { idempotencyKey: 'a' },
    { grantPoints: 10 },
    { status: 'active' },
  ])('rejects ambiguous or invalid change %j', (patch) => {
    expect(() => readAdjustment({ ...request, ...patch })).toThrow()
  })
})
describe('Invitation evidence', () => {
  it('keeps the invitation path independent from commercial attribution', () => {
    expect(
      invitePath(
        'child',
        new Map([
          ['child', 'parent'],
          ['parent', 'root'],
        ]),
      ),
    ).toEqual({ path: ['root', 'parent'], cycle: false })
    expect(invitePath('orphan', new Map())).toEqual({ path: [], cycle: false })
  })
  it('stops at cycles and self-invitations', () => {
    expect(
      invitePath(
        'a',
        new Map([
          ['a', 'b'],
          ['b', 'a'],
        ]),
      ),
    ).toEqual({ path: ['b'], cycle: true })
    expect(invitePath('a', new Map([['a', 'a']]))).toEqual({ path: [], cycle: true })
  })
})
