import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  grants: [] as Array<Record<string, unknown>>,
  walletIncrements: 0,
}))

const txMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(async () => []),
  balanceTransaction: {
    findFirst: vi.fn(async () => null),
    create: vi.fn(async () => ({ id: 'tx-1' })),
  },
  userBalance: {
    upsert: vi.fn(async () => {
      state.walletIncrements += 1
      return { balance: 20 }
    }),
  },
  creditGrantBucket: {
    findMany: vi.fn(async () => []),
    findUnique: vi.fn(async () => null),
    create: vi.fn(async () => ({ id: 'bucket-1' })),
  },
}))

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(async (callback: (tx: typeof txMock) => Promise<unknown>) => await callback(txMock)),
}))

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/billing/credit-buckets', () => ({
  hasBucketDelegate: () => true,
  grantCreditBucketInTx: vi.fn(async (_tx: unknown, params: Record<string, unknown>) => {
    state.grants.push(params)
    return { bucket: { id: 'bucket-1' }, idempotent: false, pointsAdded: params.points, amountCny: 7.5, balanceAfter: 20 }
  }),
  allocateBucketsForFreezeInTx: vi.fn(),
  settleBucketAllocationsInTx: vi.fn(),
  expireUserDueBucketsInTx: vi.fn(),
  syncBucketsForTransferInTx: vi.fn(),
}))

import { rechargeAccountPoints } from '@/lib/billing/credit-ledger'

describe('rechargeAccountPoints bucket backing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.grants = []
    state.walletIncrements = 0
  })

  it('grants a permanent admin_grant bucket instead of an unbacked wallet increment', async () => {
    const result = await rechargeAccountPoints('manager-1', 750, {
      operatorId: 'admin-1',
      idempotencyKey: 'bucket-recharge',
      note: '测试充值',
    })

    expect(state.grants).toHaveLength(1)
    expect(state.grants[0]).toMatchObject({
      userId: 'manager-1',
      sourceType: 'admin_grant',
      sourceId: 'admin-1',
      operatorId: 'admin-1',
      points: 750,
      idempotencyKey: 'bucket-recharge',
      expiresAt: null,
      refundable: false,
    })
    expect(state.walletIncrements).toBe(0)
    expect(result.amountCny).toBeCloseTo(7.5, 6)
    expect(result.target.balancePoints).toBe(2_000)
    expect(result.idempotent).toBe(false)
  })
})
