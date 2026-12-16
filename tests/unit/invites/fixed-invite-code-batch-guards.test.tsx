// @vitest-environment happy-dom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  notify: vi.fn(),
  copyTextToClipboard: vi.fn(async () => true),
}))

const dbState = vi.hoisted(() => ({
  user: {
    id: 'issuer_1',
    status: 'active',
    inviteIssuerEnabled: true,
    inviteIssuerQuota: 100,
    inviteIssuerBonusPoints: 300,
  },
  fixedCode: {
    id: 'fc_1',
    code: 'LMFIXED01',
    issuerType: 'whitelisted_issuer',
    issuerUserId: 'issuer_1',
    fixedOwnerUserId: 'issuer_1',
    label: '十二月训练营',
    maxUses: 100,
    usedCount: 2,
    bonusPoints: 300,
    status: 'active',
    redeemedByUserId: null as string | null,
    redeemedAt: null as Date | null,
    expiresAt: null as Date | null,
    trialDurationHours: 24 as number | null,
    createdByUserId: 'issuer_1',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  },
  batches: [
    {
      id: 1,
      codeId: 'fc_1',
      label: '十二月训练营' as string | null,
      expiresAt: null as Date | null,
      trialDurationHours: 24 as number | null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  ],
  redemptions: [
    {
      id: 'red_1',
      codeId: 'fc_1',
      batchId: 1,
      code: 'LMFIXED01',
      issuerType: 'whitelisted_issuer',
      issuerUserId: 'issuer_1',
      redeemedByUserId: 'stu_1',
      bonusPoints: 300,
      expiresAt: null,
      redeemedAt: new Date('2026-12-02T00:00:00.000Z'),
      studentNote: null,
      batch: {
        id: 1,
        codeId: 'fc_1',
        label: '十二月训练营',
        expiresAt: null,
        trialDurationHours: 24,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    },
  ],
  legacyCode: {
    id: 'leg_active',
    code: 'LMLEG1',
    issuerType: 'whitelisted_issuer',
    issuerUserId: 'issuer_1',
    fixedOwnerUserId: null,
    label: '老码',
    maxUses: 1,
    usedCount: 0,
    bonusPoints: 100,
    status: 'active',
    redeemedByUserId: null,
    redeemedAt: null,
    expiresAt: null,
    trialDurationHours: null,
    createdByUserId: 'issuer_1',
    createdAt: new Date('2026-11-20T00:00:00.000Z'),
    updatedAt: new Date('2026-11-20T00:00:00.000Z'),
  },
}))

const prismaMock = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: 'issuer_1' }]),
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) =>
        where.id === dbState.user.id ? dbState.user : null,
      ),
      findMany: vi.fn(async () => []),
    },
    platformAccessInviteCode: {
      count: vi.fn(async () => 0),
      findUnique: vi.fn(async ({ where }: { where: { fixedOwnerUserId?: string; id?: string } }) => {
        if (where.fixedOwnerUserId === dbState.user.id || where.id === dbState.fixedCode.id) return dbState.fixedCode
        return null
      }),
      findFirst: vi.fn(async () => dbState.fixedCode),
      findMany: vi.fn(async ({ where }: { where?: { issuerUserId?: string | { in?: string[] } } } = {}) => {
        let list = [dbState.fixedCode, dbState.legacyCode]
        if (typeof where?.issuerUserId === 'string') {
          list = list.filter((c) => c.issuerUserId === where.issuerUserId)
        } else if (where?.issuerUserId && typeof where.issuerUserId === 'object' && Array.isArray(where.issuerUserId.in)) {
          const set = new Set(where.issuerUserId.in)
          list = list.filter((c) => c.issuerUserId && set.has(c.issuerUserId))
        }
        return list
      }),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(dbState.fixedCode, data)
        return dbState.fixedCode
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    platformAccessInviteRedemption: {
      findMany: vi.fn(async ({ where }: { where?: { issuerUserId?: string | { in?: string[] }; codeId?: { in?: string[] } } } = {}) => {
        let list = [...dbState.redemptions]
        if (typeof where?.issuerUserId === 'string') {
          list = list.filter((r) => r.issuerUserId === where.issuerUserId)
        } else if (where?.issuerUserId && typeof where.issuerUserId === 'object' && Array.isArray(where.issuerUserId.in)) {
          const set = new Set(where.issuerUserId.in)
          list = list.filter((r) => r.issuerUserId && set.has(r.issuerUserId))
        }
        if (where?.codeId && Array.isArray(where.codeId.in)) {
          const set = new Set(where.codeId.in)
          list = list.filter((r) => set.has(r.codeId))
        }
        return list
      }),
    },
    inviteBatch: {
      findMany: vi.fn(async () => dbState.batches),
      findFirst: vi.fn(async () => dbState.batches[dbState.batches.length - 1] ?? null),
      create: vi.fn(async ({ data }: { data: { codeId: string; label: string | null; expiresAt: Date | null; trialDurationHours: number | null } }) => {
        const rec = { id: dbState.batches.length + 1, ...data, createdAt: new Date() }
        dbState.batches.push(rec)
        return rec
      }),
    },
    userBalance: { findMany: vi.fn(async () => []) },
    balanceTransaction: { findMany: vi.fn(async () => []) },
    usageCost: { findMany: vi.fn(async () => []) },
    userCreditOrder: { findMany: vi.fn(async () => []) },
  }
  return {
    ...tx,
    $transaction: vi.fn(async <T,>(fn: (client: typeof tx) => Promise<T>) => fn(tx)),
  }
})

vi.mock('@/lib/api-fetch', () => ({ apiFetch: mocks.apiFetch }))
vi.mock('@/lib/ui/feedback', () => ({ notify: mocks.notify }))
vi.mock('@/lib/ui/clipboard', () => ({ copyTextToClipboard: mocks.copyTextToClipboard }))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))

import { FixedInviteCodeCard, type FixedInviteCodeData } from '@/components/invites/FixedInviteCodeCard'
import { updateIssuerFixedInviteCode } from '@/lib/auth/personal-access-gate'
import { listIssuerInviteCodes } from '@/lib/invites/issuer-stats'

describe('inv80 invite batch guards & filter intersection', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.clearAllMocks()
    dbState.fixedCode.label = '十二月训练营'
    dbState.fixedCode.trialDurationHours = 24
    dbState.fixedCode.expiresAt = null
    dbState.fixedCode.status = 'active'
    dbState.batches.length = 1
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  })

  it('FixedInviteCodeCard renders !code error with role="alert" and prevents no-op batch save', async () => {
    const onUpdated = vi.fn()
    mocks.apiFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: '配额不足' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await act(async () => {
      root.render(<FixedInviteCodeCard fixedCode={null} canIssue locale="zh" onUpdated={onUpdated} />)
    })
    await act(async () => {
      ;(container.querySelector('button') as HTMLButtonElement).click()
      await Promise.resolve()
      await Promise.resolve()
    })
    const alertEl = container.querySelector('[role="alert"]')
    expect(alertEl?.textContent).toContain('配额不足')

    // Now render existing code and click save-batch without modifying label/expiry/trial
    const fixedCode: FixedInviteCodeData = {
      id: 'fc_1',
      code: 'LMFIXED01',
      label: '十二月训练营',
      maxUses: 100,
      usedCount: 2,
      bonusPoints: 300,
      status: 'active',
      expiresAt: null,
      trialDurationHours: 24,
      isExpired: false,
      createdAt: '2026-12-01T00:00:00.000Z',
    }
    await act(async () => {
      root.render(<FixedInviteCodeCard fixedCode={fixedCode} canIssue locale="zh" onUpdated={onUpdated} />)
    })
    mocks.apiFetch.mockClear()
    await act(async () => {
      ;(container.querySelector('[data-testid="save-batch"]') as HTMLButtonElement).click()
    })
    expect(mocks.apiFetch).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('请先修改')

    // Modify only label -> sends { label } without triggering extra fields
    const labelInput = container.querySelector('input[aria-label="批次备注"]') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(labelInput, '一月训练营')
      labelInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    mocks.apiFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ fixedCode: { ...fixedCode, label: '一月训练营' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await act(async () => {
      ;(container.querySelector('[data-testid="save-batch"]') as HTMLButtonElement).click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(mocks.apiFetch.mock.calls[0]?.[1]?.body))).toEqual({ label: '一月训练营' })
  })

  it('updateIssuerFixedInviteCode skips duplicate InviteBatch creation when values are unchanged', async () => {
    const unchanged = await updateIssuerFixedInviteCode({
      issuerUserId: 'issuer_1',
      label: '十二月训练营',
      trialDurationHours: 24,
    })
    expect(unchanged.label).toBe('十二月训练营')
    expect(prismaMock.inviteBatch.create).not.toHaveBeenCalled()
    expect(prismaMock.platformAccessInviteCode.update).not.toHaveBeenCalled()

    await updateIssuerFixedInviteCode({
      issuerUserId: 'issuer_1',
      label: '全新批次名',
    })
    expect(prismaMock.inviteBatch.create).toHaveBeenCalledTimes(1)
  })

  it('listIssuerInviteCodes intersects batchId and status filters instead of letting batchId overwrite status', async () => {
    const redeemedBatch = await listIssuerInviteCodes({
      issuerUserId: 'issuer_1',
      batchId: '1',
      status: 'all',
      range: { key: 'all', startAt: null, endAt: null },
    })
    expect(redeemedBatch.items).toHaveLength(1)

    const activeAndBatch = await listIssuerInviteCodes({
      issuerUserId: 'issuer_1',
      batchId: '1',
      status: 'active',
      range: { key: 'all', startAt: null, endAt: null },
    })
    expect(activeAndBatch.items).toHaveLength(0)

    const activeOnly = await listIssuerInviteCodes({
      issuerUserId: 'issuer_1',
      status: 'active',
      range: { key: 'all', startAt: null, endAt: null },
    })
    expect(activeOnly.items).toHaveLength(1)
    expect(activeOnly.items[0]?.code).toBe('LMLEG1')
  })
})
