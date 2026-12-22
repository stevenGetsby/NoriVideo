import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMockRequest } from '../../helpers/request'

const authState = vi.hoisted(() => ({
  session: {
    user: {
      id: 'owner-1',
      actorId: 'owner-1',
      name: '团队主账号',
      role: 'admin',
      accountLayer: 'team_admin',
      billingOrigin: 'b2b_managed',
      workspaceOwnerId: 'owner-1',
      workspaceMode: 'team',
      permissions: ['admin'],
    },
  },
}))

const txMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(async () => []),
  user: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  opsAuditLog: {
    createMany: vi.fn(),
  },
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
  },
}))

vi.mock('@/lib/api-auth', () => ({
  requireUserAuth: async () => ({ session: authState.session }),
  isErrorResponse: (value: unknown) => value instanceof Response,
  forbidden: (message: string) => new Response(JSON.stringify({ message }), { status: 403 }),
}))

import { POST } from '@/app/api/workspace/team-overview/batch-leader/route'

function makeMember(overrides: Partial<{
  id: string
  name: string
  role: string
  status: string
  projectLeader: boolean
  permissions: string[]
  workspaceOwnerId: string | null
  parentAccountId: string | null
}> = {}) {
  return {
    id: overrides.id ?? 'sub-1',
    name: overrides.name ?? '成员A',
    role: overrides.role ?? 'storyboard',
    roleLabel: null,
    accountLayer: 'member',
    billingOrigin: 'b2b_managed',
    opsScopes: [],
    status: overrides.status ?? 'active',
    permissions: overrides.permissions ?? [],
    projectLeader: overrides.projectLeader ?? false,
    workspaceOwnerId: overrides.workspaceOwnerId ?? 'owner-1',
    parentAccountId: overrides.parentAccountId ?? 'owner-1',
    coinCredits: 0,
    dailyPointLimit: null,
    pointMode: 'allocated',
    balance: { balance: 0 },
    createdAt: new Date(),
    updatedAt: new Date(),
    lastLoginAt: null,
  }
}

describe('POST /api/workspace/team-overview/batch-leader', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    txMock.user.updateMany.mockResolvedValue({ count: 1 })
    txMock.opsAuditLog.createMany.mockResolvedValue({ count: 1 })
  })

  it('batch enables projectLeader, skips already-leader members, and writes audit logs', async () => {
    txMock.user.findMany.mockResolvedValueOnce([
      makeMember({ id: 'sub-1', name: '甲', projectLeader: false }),
      makeMember({ id: 'sub-2', name: '乙', projectLeader: true }),
    ])

    const res = await POST(buildMockRequest({
      path: '/api/workspace/team-overview/batch-leader',
      method: 'POST',
      body: { userIds: ['sub-1', 'sub-2'], projectLeader: true },
    }), { params: Promise.resolve({}) })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      projectLeader: true,
      updatedCount: 1,
      skippedCount: 1,
      updatedUserIds: ['sub-1'],
    })
    expect(txMock.user.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['sub-1'] } },
      data: { projectLeader: true },
    })
    expect(txMock.opsAuditLog.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          operatorUserId: 'owner-1',
          scope: 'team',
          action: 'member.access.bulk_leader',
          targetId: 'sub-1',
          beforeJson: { leader: false },
          afterJson: { leader: true },
        }),
      ],
    })
  })

  it('rejects promoting readonly viewer subaccounts to projectLeader', async () => {
    txMock.user.findMany.mockResolvedValueOnce([
      makeMember({ id: 'sub-viewer', name: '只读成员', permissions: ['memberViewer'] }),
    ])

    const res = await POST(buildMockRequest({
      path: '/api/workspace/team-overview/batch-leader',
      method: 'POST',
      body: { userIds: ['sub-viewer'], projectLeader: true },
    }), { params: Promise.resolve({}) })
    expect(res.status).toBe(400)
    expect(txMock.user.updateMany).not.toHaveBeenCalled()
    expect(txMock.opsAuditLog.createMany).not.toHaveBeenCalled()
  })

  it('rejects cross-workspace or inactive accounts with 403', async () => {
    txMock.user.findMany.mockResolvedValueOnce([
      makeMember({ id: 'other-ws', name: '外部成员', workspaceOwnerId: 'owner-other', parentAccountId: 'owner-other' }),
    ])

    const res = await POST(buildMockRequest({
      path: '/api/workspace/team-overview/batch-leader',
      method: 'POST',
      body: { userIds: ['other-ws'], projectLeader: true },
    }), { params: Promise.resolve({}) })
    expect(res.status).toBe(403)
    expect(txMock.user.updateMany).not.toHaveBeenCalled()
  })
})
