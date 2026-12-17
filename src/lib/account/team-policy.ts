import { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/api-errors'
import { MAX_MANAGED_MEMBERS } from './team-limits'

export function readTeamPolicy(body: Record<string, unknown>) {
  const { memberLimit, teamRemark } = body
  if (memberLimit === undefined && teamRemark === undefined) return null
  if (memberLimit !== undefined && (typeof memberLimit !== 'number' || !Number.isSafeInteger(memberLimit) || memberLimit < 0 || memberLimit > MAX_MANAGED_MEMBERS)) {
    throw new ApiError('INVALID_PARAMS', { message: `子账号上限必须是 0–${MAX_MANAGED_MEMBERS} 的整数。` })
  }
  if (teamRemark !== undefined && (typeof teamRemark !== 'string' || teamRemark.trim().length > 80 || /[\u0000-\u001f\u007f]/u.test(teamRemark))) {
    throw new ApiError('INVALID_PARAMS', { message: '团队备注最多 80 个字符，不能包含控制字符。' })
  }
  return { seatLimit: memberLimit === undefined ? undefined : memberLimit + 1, remark: teamRemark?.trim() }
}

export function teamRemarkOf(settings: unknown) {
  if (!settings || typeof settings !== 'object' || !('platformTeamRemark' in settings)) return ''
  return typeof settings.platformTeamRemark === 'string' ? settings.platformTeamRemark : ''
}

export async function updateTeamPolicy(tx: Prisma.TransactionClient, userId: string, operatorId: string, policy: NonNullable<ReturnType<typeof readTeamPolicy>>) {
  const [profile] = await tx.$queryRaw<Array<{ seatLimit: number; mode: string }>>(Prisma.sql`
    SELECT seatLimit, mode FROM workspace_team_profiles WHERE userId = ${userId} FOR UPDATE`)
  const owner = await tx.user.findFirst({ where: {
    id: userId, parentAccountId: operatorId, role: 'admin', accountLayer: 'team_admin', billingOrigin: 'b2b_managed', status: { not: 'deleted' },
  }, select: { id: true, name: true } })
  if (!owner || (profile && profile.mode !== 'team')) throw new ApiError('FORBIDDEN', { message: '只能设置直属企业团队。' })
  if (!profile || (policy.seatLimit !== undefined && policy.seatLimit < profile.seatLimit)) {
    const members = await tx.user.count({ where: { workspaceOwnerId: userId, id: { not: userId }, status: { not: 'deleted' } } })
    if (policy.seatLimit !== undefined && members >= policy.seatLimit) throw new ApiError('INVALID_PARAMS', { message: `已有 ${members} 个子账号（含停用），上限不能低于当前人数。` })
    if (!profile) {
      await tx.workspaceTeamProfile.create({ data: { userId, mode: 'team', displayName: owner.name,
        seatLimit: policy.seatLimit ?? Math.max(10, members + 1), settings: { platformTeamRemark: policy.remark ?? '' } } })
      return
    }
  }
  const current = await tx.workspaceTeamProfile.findUniqueOrThrow({ where: { userId }, select: { settings: true } })
  const settings = current.settings ?? {}
  if (policy.remark !== undefined && (typeof settings !== 'object' || Array.isArray(settings))) {
    throw new ApiError('INVALID_PARAMS', { message: '团队原有设置格式异常，未覆盖。' })
  }
  await tx.workspaceTeamProfile.update({ where: { userId }, data: {
    ...(policy.seatLimit !== undefined ? { seatLimit: policy.seatLimit } : {}),
    ...(policy.remark !== undefined ? { settings: { ...(settings as Prisma.JsonObject), platformTeamRemark: policy.remark } } : {}),
  } })
}
