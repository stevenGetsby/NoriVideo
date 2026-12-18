import { prisma } from '@/lib/prisma'
import { ApiError } from '@/lib/api-errors'
import { buildAdminPhoneSearchClauses } from '@/lib/auth/personal-signup'
import { isTeamMemberAccount } from '@/lib/account/hierarchy'
import { normalizeAccountRole } from '@/lib/account/permissions'
import { z } from 'zod'

export async function findIssuerCandidates(text: string) {
  const q = text.trim()
  if (!q || q.length > 191) return []
  const rows = await prisma.user.findMany({
    where: {
      status: 'active',
      role: { not: 'super_admin' },
      accountLayer: { not: 'team_member' },
      OR: [{ id: q }, { name: { contains: q } }, ...buildAdminPhoneSearchClauses(q)],
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: 30,
    select: {
      id: true,
      name: true,
      phoneMasked: true,
      role: true,
      accountLayer: true,
      inviteIssuerEnabled: true,
      inviteIssuerQuota: true,
      inviteIssuerBonusPoints: true,
      inviteIssuerGrantedAt: true,
    },
  })
  return rows
    .filter((r) => normalizeAccountRole(r.role) !== 'super_admin' && !isTeamMemberAccount(r))
    .slice(0, 12)
    .map((r) => ({
      userId: r.id,
      name: r.name,
      phone: r.phoneMasked,
      enabled: r.inviteIssuerEnabled,
      quota: r.inviteIssuerQuota,
      bonusPoints: r.inviteIssuerBonusPoints,
      existing: !!r.inviteIssuerGrantedAt || r.inviteIssuerEnabled,
    }))
}
const limit = z.number().int().min(0).max(100000)
const change = z
  .object({
    action: z.literal('limits'),
    userId: z.string().min(1),
    codeId: z.string().nullable(),
    previousQuota: limit.nullable(),
    previousMax: limit.nullable(),
    quota: limit,
    maxUses: limit.nullable(),
  })
  .strict()
export async function changeIssuerLimits(operatorUserId: string, body: unknown) {
  const parsed = change.safeParse(body)
  if (!parsed.success) throw new ApiError('INVALID_PARAMS', { message: '请填写 0 至 100000 的整数，0 表示不限。' })
  const b = parsed.data
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM user WHERE id=${b.userId} FOR UPDATE`
      const u = await tx.user.findUnique({
        where: { id: b.userId },
        select: {
          role: true,
          status: true,
          accountLayer: true,
          inviteIssuerEnabled: true,
          inviteIssuerGrantedAt: true,
          inviteIssuerQuota: true,
        },
      })
      if (
        !u ||
        u.status === 'deleted' ||
        normalizeAccountRole(u.role) === 'super_admin' ||
        isTeamMemberAccount(u) ||
        (!u.inviteIssuerEnabled && !u.inviteIssuerGrantedAt)
      )
        throw new ApiError('FORBIDDEN')
      const code = await tx.platformAccessInviteCode.findUnique({
        where: { fixedOwnerUserId: b.userId },
        select: { id: true, maxUses: true, issuerUserId: true },
      })
      if (
        u.inviteIssuerQuota !== b.previousQuota ||
        (code?.id ?? null) !== b.codeId ||
        (code?.maxUses ?? null) !== b.previousMax ||
        !!code !== (b.maxUses !== null) ||
        (code && code.issuerUserId !== b.userId)
      )
        throw new ApiError('CONFLICT', { message: '配额或固定码已变化，请刷新后再修改。' })
      const quota = b.quota || null
      await tx.user.update({ where: { id: b.userId }, data: { inviteIssuerQuota: quota } })
      if (code && b.maxUses !== null) {
        const result = await tx.platformAccessInviteCode.updateMany({
          where: { id: code.id, fixedOwnerUserId: b.userId, maxUses: code.maxUses },
          data: { maxUses: b.maxUses },
        })
        if (result.count !== 1) throw new ApiError('CONFLICT', { message: '固定码已变化，请刷新。' })
      }
      await tx.opsAuditLog.create({
        data: {
          operatorUserId,
          scope: 'invite_issuer',
          action: 'limits',
          targetType: 'user',
          targetId: b.userId,
          beforeJson: { quota: b.previousQuota, maxUses: b.previousMax },
          afterJson: { quota, maxUses: b.maxUses, codeId: b.codeId },
        },
      })
      return { success: true, quota, maxUses: b.maxUses }
    },
    { isolationLevel: 'ReadCommitted' },
  )
}
