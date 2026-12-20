import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { prisma } from '@/lib/prisma'
import { acceptTeamInviteCode, createTeamInviteCode } from '@/lib/team/invite-codes'
import { isComposeFixture } from '../../helpers/compose-fixture'

it.skipIf(process.env.NORI_ASSETS_DB_TEST !== '1').each([
  { maxUses: 1, seatLimit: 4 },
  { maxUses: 4, seatLimit: 2 },
])('commits exactly one membership for the final use or seat ($maxUses uses, $seatLimit seats)', async ({ maxUses, seatLimit }) => {
  if (!isComposeFixture(new URL(process.env.DATABASE_URL || ''))) throw new Error('Expected disposable compose database')
  const id = randomUUID()
  await prisma.user.create({ data: { id, name: `owner-${id}`, role: 'admin', billingOrigin: 'b2b_managed' } })
  try {
    await prisma.workspaceTeamProfile.create({ data: { userId: id, mode: 'team', seatLimit } })
    const issue = () => createTeamInviteCode({ workspaceOwnerId: id, createdByUserId: id, maxUses })
    const first = await issue()
    const second = maxUses === 1 ? first : await issue()
    const results = await Promise.allSettled([first, second].map((invite, i) => acceptTeamInviteCode({
      rawCode: invite.code, username: `member-${id}-${i}`, password: randomUUID(),
    })))
    expect(results.filter(r => r.status === 'fulfilled'), JSON.stringify(results.map(r => r.status === 'rejected' && r.reason?.message))).toHaveLength(1)
    const failure = results.find(r => r.status === 'rejected')
    expect(failure?.reason.message).toMatch(maxUses === 1 ? /无效|已停用|次数已满/ : /席位已满/)
    expect(await prisma.user.count({ where: { workspaceOwnerId: id } })).toBe(1)
    const codes = await prisma.teamInviteCode.findMany({ where: { workspaceOwnerId: id } })
    expect(codes.reduce((sum, c) => sum + c.usedCount, 0)).toBe(1)
    expect(await prisma.opsAuditLog.count({ where: { targetId: { in: codes.map(c => c.id) }, action: 'invite.join' } })).toBe(1)
  } finally {
    await prisma.opsAuditLog.deleteMany({ where: { targetId: { in: (await prisma.teamInviteCode.findMany({ where: { workspaceOwnerId: id } })).map(c => c.id) } } })
    await prisma.teamInviteCode.deleteMany({ where: { workspaceOwnerId: id } })
    await prisma.user.deleteMany({ where: { workspaceOwnerId: id } })
    await prisma.user.delete({ where: { id } })
  }
})
