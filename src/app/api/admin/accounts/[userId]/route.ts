import { readTeamPolicy, updateTeamPolicy } from '@/lib/account/team-policy'
import { Prisma } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { forbidden, isErrorResponse, requireAdminAuth } from '@/lib/api-auth'
import { memberControls, memberUntil, parseControls, setControls } from '@/lib/account/member-controls'
import { prisma } from '@/lib/prisma'
import { logInfo } from '@/lib/logging/core'
import { cnyToPoints } from '@/lib/billing/credit-policy'
import {
  isAccountStatus,
  isSubaccountRole,
  normalizeAccountRole,
  type AccountStatus,
} from '@/lib/account/permissions'
import {
  isDirectSubaccountOf,
  managedAccountSelect,
  serializeManagedAccount,
  type ManagedAccountRecord,
} from '@/lib/account/management'
import {
  isValidDailyPointLimitInput,
  normalizeDailyPointLimit,
} from '@/lib/billing/daily-limit'
import { parsePointMode } from '@/lib/billing/point-mode'

const USERNAME_MAX_LENGTH = 64
const PASSWORD_MIN_LENGTH = 8
const PASSWORD_MAX_LENGTH = 128
const DELETED_ACCOUNT_STATUS = 'deleted'

function readUsername(value: unknown): string | undefined {
  if (value === undefined) return undefined
  const username = typeof value === 'string' ? value.trim() : ''
  if (
    username.length < 2
    || username.length > USERNAME_MAX_LENGTH
    || /[\u0000-\u001f\u007f]/u.test(username)
  ) {
    throw new ApiError('INVALID_PARAMS', { message: '账号长度需为 2–64 个字符，且不能包含控制字符。' })
  }
  return username
}

function readPassword(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string' || value.length < PASSWORD_MIN_LENGTH || value.length > PASSWORD_MAX_LENGTH) {
    throw new ApiError('INVALID_PARAMS', { message: '密码长度需为 8–128 个字符。' })
  }
  return value
}


function readDailyPointLimit(value: unknown): number | null {
  if (!isValidDailyPointLimitInput(value)) {
    throw new ApiError('INVALID_PARAMS', {
      message: '每日上限必须是 0–100000000 的整数积分或 unlimited（0 禁止生成，unlimited 不限量）。',
    })
  }
  return normalizeDailyPointLimit(value)
}

function canManageTarget(
  operatorId: string,
  operatorRole: ReturnType<typeof normalizeAccountRole>,
  target: ManagedAccountRecord,
) {
  const targetRole = normalizeAccountRole(target.role)
  if (operatorRole === 'super_admin') {
    return targetRole === 'admin' && target.parentAccountId === operatorId
  }
  return operatorRole === 'admin'
    && isSubaccountRole(targetRole)
    && isDirectSubaccountOf(target, operatorId)
}

async function readTarget(userId: string) {
  const account = await prisma.user.findFirst({
    where: { id: userId, status: { not: DELETED_ACCOUNT_STATUS } },
    select: managedAccountSelect,
  })
  if (!account) throw new ApiError('NOT_FOUND', { message: '账号不存在。' })
  return account
}

export const PATCH = apiHandler(async (
  request: NextRequest,
  context: { params: Promise<{ userId: string }> },
) => {
  const authResult = await requireAdminAuth()
  if (isErrorResponse(authResult)) return authResult

  const operatorId = authResult.session.user.actorId || authResult.session.user.id
  const operatorRole = normalizeAccountRole(authResult.session.user.role)
  const { userId } = await context.params
  const current = await readTarget(userId)
  if (!canManageTarget(operatorId, operatorRole, current)) {
    return forbidden(operatorRole === 'super_admin'
      ? '平台 Admin 只能管理自己创建的管理账号。'
      : '管理账号只能管理自己工作区内的角色子账号。')
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>
  const policy = readTeamPolicy(body)
  if (policy && operatorRole !== 'super_admin') return forbidden('仅平台管理员可设置团队信息。')
  const username = readUsername(body.username ?? body.name)
  const password = readPassword(body.password)
  const projectLeader = body.projectLeader === undefined ? undefined : body.projectLeader === true
  if (body.projectLeader !== undefined && typeof body.projectLeader !== 'boolean') {
    throw new ApiError('INVALID_PARAMS', { message: '项目组长身份必须是布尔值。' })
  }
  const currentRole = normalizeAccountRole(current.role)
  const isManagementAccount = currentRole === 'admin'
  const leader = projectLeader ?? current.projectLeader
  const controls = parseControls(body.memberControls, leader)
  if (body.memberControls !== undefined && (isManagementAccount || !controls)) {
    throw new ApiError('INVALID_PARAMS', { message: '子账号权限组合无效。' })
  }
  const until = memberUntil(current.permissions)
  const days = body.extendMemberDays
  if (days !== undefined && (!controls || until === null || typeof days !== 'number' || !Number.isSafeInteger(days) || days < 0 || days > 3650)) {
    throw new ApiError('INVALID_PARAMS', { message: '续期天数应为 1–3650，0 表示长期有效。' })
  }
  const nextUntil = days === undefined ? until : days === 0 ? null : Math.max(until ?? 0, Date.now()) + days * 86400000
  if (controls && !controls.viewer && nextUntil !== null && nextUntil <= Date.now()) {
    throw new ApiError('INVALID_PARAMS', { message: '成员权限已到期，请填写续期天数后再启用创作权限。' })
  }
  const permissions = controls ? setControls(current.permissions, controls).filter(p => !p.startsWith('memberUntil:')) : []
  if (nextUntil !== null) permissions.push(`memberUntil:${nextUntil}`)
  if (leader && (controls ?? memberControls(current.permissions)).viewer) {
    throw new ApiError('INVALID_PARAMS', { message: '只读成员不能同时担任项目组长。' })
  }
  const guardAccessUpdate = Boolean(controls || projectLeader !== undefined)
  if (guardAccessUpdate && body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt.toISOString()) {
    throw new ApiError('CONFLICT', { message: '成员资料已更新，请刷新后重新设置。' })
  }
  const status: AccountStatus | null | undefined = body.status === undefined
    ? undefined
    : isAccountStatus(body.status) ? body.status : null
  const requestedManagerId = body.managerId === undefined
    ? undefined
    : typeof body.managerId === 'string' ? body.managerId.trim() : ''
  const dailyPointLimitProvided = body.dailyPointLimit !== undefined
  const dailyPointLimit = dailyPointLimitProvided ? readDailyPointLimit(body.dailyPointLimit) : undefined
  const pointModeProvided = body.pointMode !== undefined
  const pointMode = pointModeProvided ? parsePointMode(body.pointMode) : undefined

  if (status === null) throw new ApiError('INVALID_PARAMS', { message: '无效的账号状态。' })
  if (isManagementAccount && projectLeader !== undefined) {
    throw new ApiError('INVALID_PARAMS', { message: '项目组长身份仅适用于子账号。' })
  }
  if (pointModeProvided && isManagementAccount) {
    throw new ApiError('INVALID_PARAMS', { message: '积分方式仅适用于子账号。' })
  }
  if (pointModeProvided && !pointMode) {
    throw new ApiError('INVALID_PARAMS', { message: '无效的积分方式。' })
  }
  if (requestedManagerId !== undefined) {
    return forbidden('账号归属不能在此修改。角色子账号始终由所属管理账号管理。')
  }

  if (
    username === undefined
    && password === undefined
    && projectLeader === undefined
    && status === undefined
    && !dailyPointLimitProvided
    && !controls && !pointModeProvided && !policy
  ) {
    throw new ApiError('INVALID_PARAMS', { message: '没有可更新的账号字段。' })
  }

  const passwordHash = password ? await bcrypt.hash(password, 12) : undefined
  try {
    const account = await prisma.$transaction(async (tx) => {
      if (policy) await updateTeamPolicy(tx, current.id, operatorId, policy)
      await tx.user.update({
        where: { id: current.id, ...(guardAccessUpdate ? { updatedAt: current.updatedAt } : {}) },
        data: {
          ...(username !== undefined ? { name: username } : {}),
          ...(controls ? { permissions } : {}),
          ...(projectLeader !== undefined ? { projectLeader } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(dailyPointLimitProvided ? { dailyPointLimit } : {}),
          ...(pointModeProvided ? { pointMode: pointMode as 'unlimited' | 'allocated' } : {}),
          ...(passwordHash ? { password: passwordHash, passwordChangeRequired: true, sessionVersion: { increment: 1 } } : {}),
        },
      })
      if (until !== nextUntil || projectLeader !== undefined && projectLeader !== current.projectLeader
        || (controls && JSON.stringify(controls) !== JSON.stringify(memberControls(current.permissions)))) {
        await tx.opsAuditLog.create({ data: {
          operatorUserId: operatorId, scope: 'team', action: 'member.access', targetType: 'user', targetId: current.id,
          beforeJson: { ...memberControls(current.permissions), leader: current.projectLeader, until },
          afterJson: { ...(controls ?? memberControls(current.permissions)), leader, until: nextUntil },
        } })
      }
      return await tx.user.findUniqueOrThrow({
        where: { id: current.id },
        select: managedAccountSelect,
      })
    })

    logInfo('[AccountAdmin] 账号已更新', {
      operatorUserId: operatorId,
      targetUserId: account.id,
      changedTeamRemark: policy?.remark !== undefined,
      memberLimit: policy?.seatLimit !== undefined ? policy.seatLimit - 1 : undefined,
      changedUsername: username !== undefined,
      changedProjectLeader: projectLeader !== undefined,
      changedMemberControls: !!controls,
      changedStatus: status !== undefined,
      changedDailyPointLimit: dailyPointLimitProvided,
      dailyPointLimit: dailyPointLimitProvided ? dailyPointLimit : undefined,
      changedPointMode: pointModeProvided,
      pointMode: pointModeProvided ? pointMode : undefined,
      resetPassword: password !== undefined,
    })

    return NextResponse.json({ success: true, account: serializeManagedAccount(account) }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ApiError('CONFLICT', { message: '该账号已存在。' })
      }
      if (error.code === 'P2025' && guardAccessUpdate) {
        throw new ApiError('CONFLICT', { message: '成员资料已更新，请刷新后重新设置。' })
      }
    }
    throw error
  }
})

async function countOwnedWorkspaceData(userId: string) {
  const counts = await Promise.all([
    // Subaccounts create inside their manager's workspace, so `userId` alone
    // does not identify projects/works that would cascade through createdById.
    prisma.work.count({
      where: {
        OR: [
          { workspaceOwnerId: userId },
          { createdById: userId },
        ],
      },
    }),
    prisma.project.count({
      where: {
        OR: [
          { userId },
          { createdById: userId },
        ],
      },
    }),
    prisma.globalCharacter.count({ where: { userId } }),
    prisma.globalLocation.count({ where: { userId } }),
    prisma.globalVoice.count({ where: { userId } }),
    prisma.task.count({ where: { userId } }),
  ])
  return counts.reduce((total, count) => total + count, 0)
}

async function permanentlyRemoveSubaccount(account: ManagedAccountRecord) {
  const tombstoneName = `deleted-${account.id}`
  return prisma.$transaction(async (tx) => {
    // Keep the row as an immutable audit principal so deleting a staff account
    // can never cascade-delete team projects, generations or billing history.
    const deleted = await tx.user.updateMany({
      where: {
        id: account.id,
        status: { not: DELETED_ACCOUNT_STATUS },
      },
      data: {
        name: tombstoneName,
        email: null,
        image: null,
        password: null,
        status: DELETED_ACCOUNT_STATUS,
        permissions: [],
        projectLeader: false,
        sessionVersion: { increment: 1 },
      },
    })
    if (deleted.count !== 1) {
      throw new ApiError('CONFLICT', { message: '账号状态已变化，请刷新后重试。' })
    }
    const wallet = await tx.userBalance.findUnique({
      where: { userId: account.id },
      select: { balance: true, frozenAmount: true },
    })
    if (Number(wallet?.balance || 0) > 0 || Number(wallet?.frozenAmount || 0) > 0) {
      const balancePoints = cnyToPoints(Number(wallet?.balance || 0))
      const frozenPoints = cnyToPoints(Number(wallet?.frozenAmount || 0))
      throw new ApiError('CONFLICT', {
        message: `该成员还有 ${balancePoints} 积分（冻结 ${frozenPoints} 积分），请先收回再删除。`,
      })
    }

    await tx.workMember.deleteMany({ where: { userId: account.id } })
    await tx.projectMember.deleteMany({ where: { userId: account.id } })
    await tx.workflowAssignment.updateMany({
      where: {
        assigneeUserId: account.id,
        status: { in: ['in_progress', 'rejected'] },
      },
      data: {
        assigneeUserId: null,
        assignedAt: null,
        submittedAt: null,
        status: 'unassigned',
      },
    })
    await tx.workspaceTeamSeat.updateMany({
      where: { memberUserId: account.id },
      data: { memberUserId: null, status: 'reserved', lastActivityAt: null },
    })
    await tx.session.deleteMany({ where: { userId: account.id } })
    return deleted
  })
}

export const DELETE = apiHandler(async (
  _request: NextRequest,
  context: { params: Promise<{ userId: string }> },
) => {
  const authResult = await requireAdminAuth()
  if (isErrorResponse(authResult)) return authResult

  const operatorId = authResult.session.user.actorId || authResult.session.user.id
  const operatorRole = normalizeAccountRole(authResult.session.user.role)
  const { userId } = await context.params
  const current = await readTarget(userId)
  const currentRole = normalizeAccountRole(current.role)

  if (current.id === operatorId) {
    throw new ApiError('CONFLICT', { message: '不能删除当前登录账号。' })
  }
  if (currentRole === 'super_admin') {
    return forbidden('平台 Admin 不能删除。')
  }
  if (!canManageTarget(operatorId, operatorRole, current)) {
    return forbidden('你只能删除自己工作区内的子账号。')
  }
  if (currentRole === 'admin' && operatorRole !== 'super_admin') {
    return forbidden('只有平台 Admin 可以删除管理账号。')
  }

  if (currentRole === 'admin') {
    const childCount = await prisma.user.count({
      where: {
        status: { not: DELETED_ACCOUNT_STATUS },
        OR: [
          { parentAccountId: current.id },
          { workspaceOwnerId: current.id },
        ],
      },
    })
    if (childCount > 0) {
      throw new ApiError('CONFLICT', { message: '该管理账号仍有角色子账号，请先由该管理账号清理后再删除。' })
    }
  }

  if (isSubaccountRole(currentRole)) {
    await permanentlyRemoveSubaccount(current)
    logInfo('[AccountAdmin] 子账号已删除', {
      operatorUserId: operatorId,
      targetUserId: current.id,
      role: currentRole,
      preservedWorkspaceData: true,
    })
    return NextResponse.json({ success: true, deletedUserId: current.id })
  }

  const ownedDataCount = await countOwnedWorkspaceData(current.id)
  if (ownedDataCount > 0) {
    throw new ApiError('CONFLICT', { message: '该账号仍拥有作品、项目、资产或任务数据，不能直接删除；可先停用账号。' })
  }

  try {
    // Repeat every user-generated-data guard in the delete predicate. This
    // closes the check/delete race without relying on FK errors, and prevents
    // createdById cascades from deleting a newly-created work or project.
    const deleted = await prisma.user.deleteMany({
      where: {
        id: current.id,
        ownedWorks: { none: {} },
        createdWorks: { none: {} },
        projects: { none: {} },
        createdProjects: { none: {} },
        globalCharacters: { none: {} },
        globalLocations: { none: {} },
        globalVoices: { none: {} },
        tasks: { none: {} },
      },
    })
    if (deleted.count !== 1) {
      throw new ApiError('CONFLICT', {
        message: '该账号的数据状态已变化，不能直接删除；可先停用账号。',
      })
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      throw new ApiError('CONFLICT', { message: '该账号仍有关联数据，不能直接删除；可先停用账号。' })
    }
    throw error
  }

  logInfo('[AccountAdmin] 账号已删除', {
    operatorUserId: operatorId,
    targetUserId: current.id,
    role: currentRole,
  })
  return NextResponse.json({ success: true, deletedUserId: current.id })
})
