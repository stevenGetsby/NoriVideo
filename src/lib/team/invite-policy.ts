import { defaultControls, parseControls } from '@/lib/account/member-controls'
import { ApiError } from '@/lib/api-errors'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'

export type InviteOptions = {
  memberControls?: unknown
  projectLeader?: unknown
  workId?: unknown
  memberDays?: unknown
}

export function invitePolicy(input: InviteOptions) {
  const leader = input.projectLeader ?? false
  const controls =
    input.memberControls === undefined ? defaultControls : parseControls(input.memberControls, leader === true)
  const workId = input.workId ?? null
  const days = input.memberDays ?? null
  if (
    !controls ||
    typeof leader !== 'boolean' ||
    (workId !== null && (typeof workId !== 'string' || !workId.trim() || workId.length > 191)) ||
    (days !== null && (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1 || days > 3650))
  ) {
    throw new ApiError('INVALID_PARAMS', { message: '成员身份、素材权限、项目或使用期限无效。' })
  }
  return { version: 1, memberControls: { ...controls }, projectLeader: leader, workId, memberDays: days }
}

export function storedPolicy(value: unknown) {
  const data = typeof value === 'string' ? JSON.parse(value) : value
  if (!data || Array.isArray(data)) return invitePolicy({})
  if (data.version !== 1 || !data.memberControls)
    throw new ApiError('CONFLICT', { message: '邀请码配置异常，请联系管理员重新生成。' })
  return invitePolicy(data)
}

export async function checkWork(
  tx: Pick<Prisma.TransactionClient, 'work'>,
  workspaceOwnerId: string,
  id: string | null,
) {
  if (id && !(await tx.work.findFirst({ where: { id, workspaceOwnerId, deletedAt: null }, select: { id: true } }))) {
    throw new ApiError('CONFLICT', { message: '指定项目不可用，请联系管理员重新生成邀请码。' })
  }
}

export function logInvite(
  tx: Prisma.TransactionClient,
  operatorUserId: string,
  targetId: string,
  action: string,
  afterJson: Prisma.InputJsonObject,
) {
  return tx.opsAuditLog.create({
    data: { scope: 'team', targetType: 'teamInvite', targetId, operatorUserId, action, afterJson },
  })
}

export async function inviteHistory(workspaceOwnerId: string, targetId: string) {
  const code = await prisma.teamInviteCode.findFirst({
    where: { id: targetId, workspaceOwnerId },
    select: { usedCount: true },
  })
  if (!code) throw new ApiError('NOT_FOUND', { message: '邀请码不可用。' })
  const rows = await prisma.opsAuditLog.findMany({
    where: { targetType: 'teamInvite', targetId, scope: 'team', action: 'invite.join' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, operatorUserId: true, afterJson: true },
  })
  const users = await prisma.user.findMany({
    where: { workspaceOwnerId, id: { in: rows.map((r) => r.operatorUserId) } },
    select: { id: true, name: true, status: true },
  })
  const members = new Map(users.map((u) => [u.id, u]))
  return {
    missing: Math.max(0, code.usedCount - rows.length),
    joins: rows.map((r) => {
      const u = members.get(r.operatorUserId)
      const data = r.afterJson as { identity: string; expiresAt: string | null }
      return {
        joinedAt: r.createdAt,
        name: u && u.status !== 'deleted' ? u.name : '已移除成员',
        status: u?.status ?? 'deleted',
        identity: data.identity,
        expiresAt: data.expiresAt,
      }
    }),
  }
}
