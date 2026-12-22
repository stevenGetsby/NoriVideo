import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  leader: {
    id: 'leader-1',
    status: 'active',
    role: 'storyboard',
    projectLeader: true,
    permissions: [] as string[],
    workspaceOwnerId: 'owner-1' as string | null,
    parentAccountId: 'owner-1' as string | undefined,
  },
  members: [{ id: 'member-1' }, { id: 'member-2' }],
  balances: new Map<string, number>([
    ['leader-1', 5], // 500 points
    ['member-1', 1], // 100 points
    ['member-2', 0],
  ]),
  txs: [] as Array<{ userId: string; type: string; amount: number; relatedId?: string; idempotencyKey?: string }>,
  audits: [] as Array<Record<string, unknown>>,
}))

const txMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(async () => []),
  user: {
    findUnique: vi.fn(async () => state.leader),
    findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
      state.members.filter((m) => where.id.in.includes(m.id)),
    ),
  },
  userBalance: {
    upsert: vi.fn(async ({ where, update }: { where: { userId: string }; update: { balance?: { increment?: number } } }) => {
      const prev = state.balances.get(where.userId) ?? 0
      const next = prev + (update.balance?.increment ?? 0)
      state.balances.set(where.userId, next)
      return { userId: where.userId, balance: new Prisma.Decimal(next.toFixed(6)) }
    }),
    updateMany: vi.fn(async ({ where, data }: { where: { userId: string; balance: { gte: Prisma.Decimal } }; data: { balance: { decrement: number } } }) => {
      const prev = state.balances.get(where.userId) ?? 0
      if (prev < where.balance.gte.toNumber()) return { count: 0 }
      state.balances.set(where.userId, Number((prev - data.balance.decrement).toFixed(6)))
      return { count: 1 }
    }),
    findUniqueOrThrow: vi.fn(async ({ where }: { where: { userId: string } }) => ({
      userId: where.userId,
      balance: new Prisma.Decimal((state.balances.get(where.userId) ?? 0).toFixed(6)),
    })),
  },
  balanceTransaction: {
    findMany: vi.fn(async ({ where }: { where: { userId: string; type: string; idempotencyKey: { in: string[] } } }) =>
      state.txs
        .filter((tx) => tx.userId === where.userId && tx.type === where.type && tx.idempotencyKey && where.idempotencyKey.in.includes(tx.idempotencyKey))
        .map((tx) => ({ relatedId: tx.relatedId, amount: new Prisma.Decimal(tx.amount.toFixed(6)) })),
    ),
    createMany: vi.fn(async ({ data }: { data: Array<{ userId: string; type: string; amount: number; relatedId?: string; idempotencyKey?: string }> }) => {
      state.txs.push(...data)
      return { count: data.length }
    }),
  },
  opsAuditLog: {
    createMany: vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
      state.audits.push(...data)
      return { count: data.length }
    }),
  },
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    balanceTransaction: txMock.balanceTransaction,
    $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
  },
}))

vi.mock('@/lib/billing/credit-buckets', () => ({
  hasBucketDelegate: () => false,
  expireUserDueBucketsInTx: vi.fn(async () => ({ expired: 0, expiringFrozen: 0, forfeitedPoints: 0 })),
  syncBucketsForTransferInTx: vi.fn(async () => ({ syncedPoints: 0 })),
  allocateBucketsForFreezeInTx: vi.fn(async () => []),
  settleBucketAllocationsInTx: vi.fn(async () => undefined),
}))

import { allocateLeaderPointsBulk } from '@/lib/billing/credit-ledger'

describe('allocateLeaderPointsBulk (independent zero-sum wallet)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.leader = {
      id: 'leader-1',
      status: 'active',
      role: 'storyboard',
      projectLeader: true,
      permissions: [],
      workspaceOwnerId: 'owner-1',
      parentAccountId: 'owner-1',
    }
    state.members = [{ id: 'member-1' }, { id: 'member-2' }]
    state.balances = new Map([
      ['leader-1', 5], // 500 pts
      ['member-1', 1], // 100 pts
      ['member-2', 0], // 0 pts
    ])
    state.txs = []
    state.audits = []
  })

  it('transfers strictly from the leader wallet with zero platform minting and replays idempotently', async () => {
    const first = await allocateLeaderPointsBulk({
      leaderUserId: 'leader-1',
      targetUserIds: ['member-1', 'member-2'],
      points: 150,
      idempotencyKey: 'req-1',
      note: '第一批制作额度',
    })

    expect(first.leaderBalancePoints).toBe(200)
    expect(state.balances.get('leader-1')).toBeCloseTo(2, 6)
    expect(state.balances.get('member-1')).toBeCloseTo(2.5, 6)
    expect(state.balances.get('member-2')).toBeCloseTo(1.5, 6)
    // Total sum conserved: 5 + 1 + 0 = 2 + 2.5 + 1.5 = 6
    expect((state.balances.get('leader-1') ?? 0) + (state.balances.get('member-1') ?? 0) + (state.balances.get('member-2') ?? 0)).toBeCloseTo(6, 6)
    expect(state.audits).toHaveLength(2)

    const replay = await allocateLeaderPointsBulk({
      leaderUserId: 'leader-1',
      targetUserIds: ['member-1', 'member-2'],
      points: 150,
      idempotencyKey: 'req-1',
    })
    expect(replay.allocated.every((row) => row.idempotent)).toBe(true)
    expect(state.balances.get('leader-1')).toBeCloseTo(2, 6)
    expect(state.audits).toHaveLength(2)
  })

  it('rejects when the leader wallet balance is insufficient without touching any wallet', async () => {
    await expect(
      allocateLeaderPointsBulk({
        leaderUserId: 'leader-1',
        targetUserIds: ['member-1', 'member-2'],
        points: 300, // needs 600, leader has 500
        idempotencyKey: 'req-too-big',
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_POINTS' })
    expect(state.balances.get('leader-1')).toBe(5)
    expect(state.balances.get('member-1')).toBe(1)
    expect(state.balances.get('member-2')).toBe(0)
  })

  it('rejects when caller is not an active non-viewer project leader', async () => {
    state.leader = { ...state.leader, projectLeader: false }
    await expect(
      allocateLeaderPointsBulk({
        leaderUserId: 'leader-1',
        targetUserIds: ['member-1'],
        points: 10,
        idempotencyKey: 'req-not-leader',
      }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' })

    state.leader = { ...state.leader, projectLeader: true, permissions: ['memberViewer'] }
    await expect(
      allocateLeaderPointsBulk({
        leaderUserId: 'leader-1',
        targetUserIds: ['member-1'],
        points: 10,
        idempotencyKey: 'req-viewer',
      }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' })
  })

  it('rejects cross-workspace targets and self-allocation', async () => {
    state.members = [{ id: 'member-1' }] // member-2 not in leader's workspace
    await expect(
      allocateLeaderPointsBulk({
        leaderUserId: 'leader-1',
        targetUserIds: ['member-1', 'member-2'],
        points: 10,
        idempotencyKey: 'req-cross-ws',
      }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' })

    await expect(
      allocateLeaderPointsBulk({
        leaderUserId: 'leader-1',
        targetUserIds: ['leader-1'],
        points: 10,
        idempotencyKey: 'req-self',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_POINTS' })
  })

  it('accepts a legacy leader that only carries parentAccountId', async () => {
    state.leader = { ...state.leader, workspaceOwnerId: null, parentAccountId: 'owner-1' }
    const result = await allocateLeaderPointsBulk({
      leaderUserId: 'leader-1',
      targetUserIds: ['member-1'],
      points: 100,
      idempotencyKey: 'req-legacy-leader',
    })
    expect(result.leaderBalancePoints).toBe(400)
    expect(state.balances.get('leader-1')).toBeCloseTo(4, 6)
    expect(state.balances.get('member-1')).toBeCloseTo(2, 6)
  })
})
