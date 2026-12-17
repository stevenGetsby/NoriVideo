import { adjustPersonal, describeCredits, personalTarget, adjustmentScope } from '@/lib/billing/personal-adjustments'
import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireSuperAdminAuth } from '@/lib/api-auth'
import { prisma } from '@/lib/prisma'
import { resolveAdminPhone } from '@/lib/auth/personal-signup'
import { cnyToPoints } from '@/lib/billing/credit-policy'
import { toMoneyNumber } from '@/lib/billing/money'
import { normalizeUserConcurrencyPolicy } from '@/lib/workflow-concurrency'

export const GET = apiHandler(async (_request: NextRequest, context: { params: Promise<{ userId: string }> }) => {
  const authResult = await requireSuperAdminAuth()
  if (isErrorResponse(authResult)) return authResult

  const { userId } = await context.params
  const user = await prisma.user.findFirst({
    where: { id: userId, ...personalTarget },
    select: {
      id: true,
      name: true,
      role: true,
      status: true,
      phoneMasked: true,
      phoneEncrypted: true,
      inviteCode: true,
      membershipTier: true,
      ahaOfferExpiresAt: true,
      ahaOfferUsedAt: true,
      createdAt: true,
      lastLoginAt: true,
      balance: {
        select: { balance: true, frozenAmount: true, totalSpent: true },
      },
      membershipSubscription: true,
      workspaceTeamProfile: true,
      preferences: {
        select: {
          analysisConcurrency: true,
          imageConcurrency: true,
          videoConcurrency: true,
          voiceConcurrency: true,
          concurrencyCap: true,
        },
      },
    },
  })

  if (!user) {
    throw new ApiError('NOT_FOUND', { message: '个人用户不存在。' })
  }

  const [buckets, orders, transactions, adjustments] = await Promise.all([
    prisma.creditGrantBucket.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.paymentOrder.findMany({
      where: { workspaceOwnerId: userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        orderNo: true,
        planCode: true,
        orderKind: true,
        provider: true,
        status: true,
        payableFen: true,
        paidAt: true,
        settledAt: true,
        createdAt: true,
      },
    }),
    prisma.balanceTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        type: true,
        amount: true,
        balanceAfter: true,
        description: true,
        createdAt: true,
      },
    }),
    prisma.opsAuditLog.findMany({
      where: { scope: adjustmentScope, targetId: userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ])

  const { phoneEncrypted: _omitPhoneEncrypted, preferences, ...safeUser } = user

  return NextResponse.json({
    success: true,
    user: {
      ...safeUser,
      phoneMasked: resolveAdminPhone(user),
      balancePoints: user.balance ? cnyToPoints(toMoneyNumber(user.balance.balance)) : 0,
      frozenPoints: user.balance ? cnyToPoints(toMoneyNumber(user.balance.frozenAmount)) : 0,
      totalSpentPoints: user.balance ? cnyToPoints(toMoneyNumber(user.balance.totalSpent)) : 0,
      concurrency: normalizeUserConcurrencyPolicy(preferences),
    },
    buckets: await describeCredits(prisma, userId, buckets),
    adjustments,
    orders,
    transactions,
  })
})

export const PATCH = apiHandler(async (request: NextRequest, context: { params: Promise<{ userId: string }> }) => {
  const authResult = await requireSuperAdminAuth()
  if (isErrorResponse(authResult)) return authResult

  const operatorId = authResult.session.user.actorId || authResult.session.user.id
  const { userId } = await context.params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

  if (!body || typeof body !== 'object') throw new ApiError('INVALID_PARAMS')
  if (body.grantPoints !== undefined || body.reclaimPoints !== undefined) {
    const result = await adjustPersonal(operatorId, userId, body)
    return NextResponse.json({ success: true, ...result })
  }
  const target = await prisma.user.findFirst({
    where: { id: userId, ...personalTarget },
    select: { id: true, role: true, accountLayer: true, parentAccountId: true, status: true },
  })
  if (
    !target ||
    (target.role !== 'admin' && !(target.role === 'personal' && target.accountLayer === 'personal_user')) ||
    target.parentAccountId !== null ||
    target.status === 'deleted'
  ) {
    throw new ApiError('NOT_FOUND', { message: '个人用户不存在或非 C2C 自助账号。' })
  }

  let updatedStatus = target.status
  if (body.status === 'active' || body.status === 'disabled') {
    const res = await prisma.user.update({
      where: { id: userId },
      data: {
        status: body.status,
        ...(body.status === 'disabled' ? { sessionVersion: { increment: 1 } } : {}),
      },
      select: { status: true },
    })
    updatedStatus = res.status
  }

  return NextResponse.json({ success: true, status: updatedStatus })
})
