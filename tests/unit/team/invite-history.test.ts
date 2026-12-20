import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  teamInviteCode: { findFirst: vi.fn() },
  opsAuditLog: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
import { inviteHistory, storedPolicy } from '@/lib/team/invite-policy'

describe('team invite history', () => {
  beforeEach(() => vi.resetAllMocks())

  it('rejects foreign codes before reading logs or users', async () => {
    db.teamInviteCode.findFirst.mockResolvedValue(null)
    await expect(inviteHistory('mine', 'foreign')).rejects.toThrow()
    expect(db.teamInviteCode.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'foreign', workspaceOwnerId: 'mine' } }),
    )
    expect(db.opsAuditLog.findMany).not.toHaveBeenCalled()
    expect(db.user.findMany).not.toHaveBeenCalled()
  })

  it('shows the untracked count without inferring missing identities or leaking removed accounts', async () => {
    db.teamInviteCode.findFirst.mockResolvedValue({ usedCount: 5 })
    db.opsAuditLog.findMany.mockResolvedValue(
      ['member', 'deleted', 'left'].map((operatorUserId) => ({
        operatorUserId,
        createdAt: new Date(),
        afterJson: { identity: '创作成员', expiresAt: null },
      })),
    )
    db.user.findMany.mockResolvedValue([
      { id: 'member', name: 'example', status: 'active' },
      { id: 'deleted', name: 'hidden', status: 'deleted' },
    ])
    const result = await inviteHistory('mine', 'invite')
    expect(db.opsAuditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { scope: 'team', targetType: 'teamInvite', targetId: 'invite', action: 'invite.join' },
      }),
    )
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceOwnerId: 'mine' }) }),
    )
    expect(result.missing).toBe(2)
    expect(result.joins.map((j) => j.name)).toEqual(['example', '已移除成员', '已移除成员'])
  })

  it('handles JSON text returned by the locking query and rejects inconsistent policies', () => {
    const controls = { viewer: true, trashOwn: false, trashShared: false, trashBulk: false }
    expect(storedPolicy(JSON.stringify({ version: 1, memberControls: controls })).memberControls).toEqual(controls)
    expect(() => storedPolicy({ version: 1, memberControls: controls, projectLeader: true })).toThrow()
    expect(() => storedPolicy({ version: 2 })).toThrow()
  })
})
