import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { forbidden, isErrorResponse, requireUserAuth } from '@/lib/api-auth'
import { canAccessTeamWorkspaceManagement } from '@/lib/account/hierarchy'
import { isDirectSubaccountOf, managedAccountSelect } from '@/lib/account/management'
import { memberControls } from '@/lib/account/member-controls'
import { isSubaccountRole, normalizeAccountRole } from '@/lib/account/permissions'
import { TEAM_BATCH_LIMIT } from '@/lib/account/team-limits'
import { requireTeamWorkspaceMode } from '@/lib/workspace/team-mode-guard'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@prisma/client'
import { logInfo } from '@/lib/logging/core'

export const POST = apiHandler(async (request: NextRequest) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult

  const operatorId = authResult.session.user.actorId || authResult.session.user.id
  const operatorRole = normalizeAccountRole(authResult.session.user.role)
  if (operatorRole === 'super_admin' || !canAccessTeamWorkspaceManagement(authResult.session.user)) {
    return forbidden('只有管理账号或 Studio 团队主账号可以批量设置项目组长。')
  }
  requireTeamWorkspaceMode(authResult.session)

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  if (typeof body.projectLeader !== 'boolean') {
    throw new ApiError('INVALID_PARAMS', { message: '项目组长身份必须是布尔值。' })
  }
  if (!Array.isArray(body.userIds) || body.userIds.some((id) => typeof id !== 'string' || !id.trim())) {
    throw new ApiError('INVALID_PARAMS', { message: '请选择要批量设置的子账号。' })
  }
  const userIds = Array.from(new Set(body.userIds.map((id) => id.trim())))
  if (userIds.length < 1 || userIds.length > TEAM_BATCH_LIMIT) {
    throw new ApiError('INVALID_PARAMS', { message: `一次请选择 1–${TEAM_BATCH_LIMIT} 个子账号。` })
  }
  const projectLeader = body.projectLeader

  const result = await prisma.$transaction(async (tx) => {
    const orderedIds = [...userIds].sort()
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM user WHERE id IN (${Prisma.join(orderedIds)}) ORDER BY id FOR UPDATE`,
    )

    const targets = await tx.user.findMany({
      where: { id: { in: orderedIds } },
      select: managedAccountSelect,
    })
    const byId = new Map(targets.map((target) => [target.id, target]))
    for (const id of orderedIds) {
      const target = byId.get(id)
      if (
        !target
        || target.status !== 'active'
        || !isSubaccountRole(normalizeAccountRole(target.role))
        || !isDirectSubaccountOf(target, operatorId)
      ) {
        return { forbidden: true as const }
      }
    }

    if (projectLeader) {
      const blockedNames = orderedIds
        .map((id) => byId.get(id)!)
        .filter((target) => memberControls(target.permissions).viewer)
        .map((target) => target.name)
      if (blockedNames.length > 0) {
        throw new ApiError('INVALID_PARAMS', {
          message: `只读或已到期成员不能设为项目组长：${blockedNames.slice(0, 5).join('、')}${blockedNames.length > 5 ? ` 等 ${blockedNames.length} 人` : ''}。请先取消勾选或恢复其创作权限。`,
        })
      }
    }

    const toUpdate = orderedIds
      .map((id) => byId.get(id)!)
      .filter((target) => target.projectLeader !== projectLeader)

    if (toUpdate.length > 0) {
      await tx.user.updateMany({
        where: { id: { in: toUpdate.map((target) => target.id) } },
        data: { projectLeader },
      })
      await tx.opsAuditLog.createMany({
        data: toUpdate.map((target) => ({
          operatorUserId: operatorId,
          scope: 'team',
          action: 'member.access.bulk_leader',
          targetType: 'user',
          targetId: target.id,
          beforeJson: { leader: target.projectLeader },
          afterJson: { leader: projectLeader },
        })),
      })
    }

    return {
      forbidden: false as const,
      updatedCount: toUpdate.length,
      skippedCount: orderedIds.length - toUpdate.length,
      updatedUserIds: toUpdate.map((target) => target.id),
    }
  }, { maxWait: 10_000, timeout: 20_000 })

  if (result.forbidden) {
    return forbidden('批量设置只能包含自己的直属启用子账号；请刷新后重新选择。')
  }

  logInfo('[AccountAdmin] 批量设置项目组长完成', {
    operatorUserId: operatorId,
    projectLeader,
    requestedCount: userIds.length,
    updatedCount: result.updatedCount,
    skippedCount: result.skippedCount,
  })

  return NextResponse.json({
    success: true,
    projectLeader,
    updatedCount: result.updatedCount,
    skippedCount: result.skippedCount,
    updatedUserIds: result.updatedUserIds,
  })
})
