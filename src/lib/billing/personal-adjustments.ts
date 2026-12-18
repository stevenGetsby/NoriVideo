import { createHash } from 'node:crypto'
import { Prisma, type CreditGrantBucket } from '@prisma/client'
import { ApiError } from '@/lib/api-errors'
import { prisma } from '@/lib/prisma'
import { cnyToPoints, pointsToCny } from './credit-policy'
import { toMoneyNumber } from './money'
import {
  expireUserDueBucketsInTx,
  hasBucketDelegate,
  lockCreditBucketsForUpdateInTx,
  lockUserBalancesForBillingInTx,
  lockUsersForBillingInTx,
  BUCKET_PRIORITY,
} from './credit-buckets'

export const adjustmentScope = 'personal_credits'
export const personalTarget: Prisma.UserWhereInput = {
  parentAccountId: null,
  workspaceOwnerId: null,
  status: { not: 'deleted' },
  OR: [
    { role: 'personal', accountLayer: 'personal_user' },
    { role: 'admin', workspaceTeamProfile: { is: { mode: 'personal' } } },
    { role: 'admin', billingOrigin: 'self_serve', phoneHash: { not: null }, workspaceTeamProfile: { is: null } },
  ],
}
type Evidence = {
  type: string
  amount: unknown
  operatorId: string | null
  externalOrderId: string | null
  idempotencyKey: string | null
}
type Redeemed = { id: string; bucketId: string | null; pointsGranted: number; code: string; userId: string }
export function creditOrigin(b: CreditGrantBucket, entry?: Evidence, redemption?: Redeemed) {
  if (b.sourceType === 'credit_pack') return '购买或兑换加油包（受保护）'
  if (b.sourceType === 'subscription_cycle') return '会员权益（受保护）'
  if (!entry || b.refundable || b.reclaimable || Number(b.initialPoints) !== cnyToPoints(Number(entry.amount)))
    return null
  if (
    b.sourceType === 'referral_bonus' &&
    entry.type === 'referral_bonus' &&
    (!entry.externalOrderId || entry.externalOrderId === b.sourceId)
  )
    return '邀请奖励'
  if (entry.externalOrderId) return null
  if (b.sourceType === 'signup_trial' && entry.type === 'signup_trial') return '新客体验'
  if (b.sourceType !== 'admin_grant' || !['recharge', 'personal_grant'].includes(entry.type)) return null
  if (
    redemption &&
    redemption.userId === b.userId &&
    redemption.bucketId === b.id &&
    redemption.id === b.sourceId &&
    redemption.pointsGranted === Number(b.initialPoints) &&
    entry.idempotencyKey === `redeem_code:${redemption.id}`
  )
    return '兑换码'
  if (
    !redemption &&
    entry.operatorId &&
    entry.operatorId === b.sourceId &&
    !entry.idempotencyKey?.startsWith('redeem_code:')
  )
    return '管理员发放'
  return null
}

export async function describeCredits(
  db: Prisma.TransactionClient,
  userId: string,
  buckets: CreditGrantBucket[],
  now = new Date(),
) {
  if (!buckets.length) return []
  const ids = buckets.map((b) => b.id)
  const [entries, codes] = await Promise.all([
    db.balanceTransaction.findMany({
      where: {
        userId,
        relatedId: { in: ids },
        amount: { gt: 0 },
        type: { in: ['signup_trial', 'referral_bonus', 'recharge', 'personal_grant'] },
      },
      select: {
        relatedId: true,
        type: true,
        amount: true,
        operatorId: true,
        externalOrderId: true,
        idempotencyKey: true,
      },
    }),
    db.creditRedemptionRecord.findMany({
      where: { userId, bucketId: { in: ids } },
      select: { id: true, userId: true, code: true, pointsGranted: true, bucketId: true },
    }),
  ])
  const byBucket = new Map<string, Evidence | undefined>()
  for (const e of entries) if (e.relatedId) byBucket.set(e.relatedId, byBucket.has(e.relatedId) ? undefined : e)
  const redeemed = new Map<string, Redeemed | undefined>()
  for (const e of codes) if (e.bucketId) redeemed.set(e.bucketId, redeemed.has(e.bucketId) ? undefined : e)
  return buckets.map((b) => {
    const code = redeemed.get(b.id)
    const origin = redeemed.has(b.id) && !code ? null : creditOrigin(b, byBucket.get(b.id), code)
    const eligible = origin && ['管理员发放', '兑换码', '新客体验', '邀请奖励'].includes(origin)
    const available =
      eligible &&
      b.status === 'active' &&
      (!b.expiresAt || b.expiresAt > now) &&
      b.remainingPoints.gt(0) &&
      b.remainingPoints.plus(b.frozenPoints).lte(b.initialPoints)
        ? Number(b.remainingPoints)
        : 0
    return {
      id: b.id,
      sourceType: b.sourceType,
      initialPoints: b.initialPoints,
      remainingPoints: b.remainingPoints,
      frozenPoints: b.frozenPoints,
      expiresAt: b.expiresAt,
      createdAt: b.createdAt,
      status: b.status,
      origin: origin || '来源待核实（受保护）',
      available,
      redemption: origin === '兑换码' && code ? `尾号 ${code.code.slice(-4)}` : '',
    }
  })
}

export function readAdjustment(body: Record<string, unknown>) {
  const reclaim = body.reclaimPoints !== undefined
  const points = reclaim ? body.reclaimPoints : body.grantPoints
  const bucketId = typeof body.bucketId === 'string' ? body.bucketId.trim() : ''
  const reason = typeof body.note === 'string' ? body.note.trim() : ''
  const key = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : ''
  if (
    body.status !== undefined ||
    reclaim === (body.grantPoints !== undefined) ||
    reclaim !== Boolean(bucketId) ||
    bucketId.length > 191 ||
    typeof points !== 'number' ||
    !Number.isFinite(points) ||
    points <= 0 ||
    points > 10_000_000 ||
    (reclaim ? Number(points.toFixed(4)) !== points : !Number.isSafeInteger(points)) ||
    !reason ||
    reason.length > 200 ||
    !/^[\w-]{16,80}$/.test(key)
  ) {
    throw new ApiError('INVALID_PARAMS', {
      message: '请检查操作、来源、积分和原因。发放需为正整数，收回最多四位小数，单次不超过一千万分。',
    })
  }
  return { points, bucketId, reason, key, action: reclaim ? 'personal_reclaim' : 'personal_grant' }
}

export async function adjustPersonal(operatorId: string, userId: string, body: Record<string, unknown>) {
  const { points, bucketId, reason, key, action } = readAdjustment(body)
  const auditId = createHash('sha256').update(`${adjustmentScope}:${operatorId}:${key}`).digest('hex')
  return prisma.$transaction(
    async (tx) => {
      await lockUsersForBillingInTx(tx, [operatorId, userId])
      const operator = await tx.user.findFirst({
        where: { id: operatorId, role: 'super_admin', status: 'active' },
        select: { name: true },
      })
      if (!operator) throw new ApiError('FORBIDDEN')
      const target = await tx.user.findFirst({ where: { id: userId, ...personalTarget }, select: { name: true } })
      if (!target) throw new ApiError('NOT_FOUND', { message: '仅支持独立个人账号。' })
      const prior = await tx.opsAuditLog.findUnique({ where: { id: auditId } })
      if (prior) {
        const result = prior.afterJson as Prisma.JsonObject
        if (
          prior.targetId !== userId ||
          prior.action !== action ||
          reason !== prior.reason ||
          points !== result.points ||
          (bucketId && bucketId !== result.bucketId)
        )
          throw new ApiError('CONFLICT', { message: '同一操作编号不能更换用户、金额、来源或原因。' })
        return { idempotent: true, auditId }
      }
      await lockUserBalancesForBillingInTx(tx, [userId])
      if (bucketId) {
        await lockCreditBucketsForUpdateInTx(tx, [bucketId])
        if (hasBucketDelegate(tx)) await expireUserDueBucketsInTx(tx, userId)
      }
      const wallet = await tx.userBalance.findUnique({ where: { userId } })
      const before = cnyToPoints(Number(wallet?.balance || 0))
      let source = '管理员发放',
        redemption = '',
        relatedId = bucketId,
        remaining = 0
      const amount = pointsToCny(points) * (bucketId ? -1 : 1)
      if (bucketId) {
        const bucket = await tx.creditGrantBucket.findFirst({ where: { id: bucketId, userId } })
        if (!bucket) throw new ApiError('NOT_FOUND')
        const [info] = await describeCredits(tx, userId, [bucket])
        if (points > info.available || points > before)
          throw new ApiError('CONFLICT', { message: '该笔来源受保护或可收回积分不足，请刷新核对。' })
        source = info.origin
        redemption = info.redemption
        remaining = info.available
        // The wallet is net of pending freezes. Never let inconsistent legacy buckets consume paid funds.
        const total = await tx.creditGrantBucket.aggregate({
          where: { userId, status: 'active' },
          _sum: { remainingPoints: true },
        })
        if (Number(total._sum.remainingPoints || 0) > before + 0.0001)
          throw new ApiError('CONFLICT', { message: '积分明细与可用余额不一致，请先对账。' })
        const changed = await tx.creditGrantBucket.updateMany({
          where: {
            id: bucketId,
            userId,
            status: 'active',
            remainingPoints: { gte: points },
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          data: {
            remainingPoints: { decrement: points },
            ...(points === remaining && !Number(bucket.frozenPoints) ? { status: 'depleted' } : {}),
          },
        })
        if (changed.count !== 1) throw new ApiError('CONFLICT')
        const debitCny = new Prisma.Decimal(toMoneyNumber(-amount).toFixed(6))
        const debit = await tx.userBalance.updateMany({
          where: { userId, balance: { gte: debitCny } },
          data: { balance: { decrement: debitCny } },
        })
        if (debit.count !== 1) throw new ApiError('CONFLICT')
      } else {
        const bucket = await tx.creditGrantBucket.create({
          data: {
            userId,
            sourceType: 'admin_grant',
            sourceId: operatorId,
            initialPoints: points,
            remainingPoints: points,
            frozenPoints: 0,
            priorityOrder: BUCKET_PRIORITY.admin_grant,
            status: 'active',
            expiresAt: null,
            refundable: false,
            reclaimable: false,
            metadata: { auditId },
          },
        })
        relatedId = bucket.id
        await tx.userBalance.upsert({
          where: { userId },
          create: { userId, balance: amount, frozenAmount: 0, totalSpent: 0 },
          update: { balance: { increment: amount } },
        })
      }
      const after = await tx.userBalance.findUniqueOrThrow({ where: { userId } })
      const entry = await tx.balanceTransaction.create({
        data: {
          userId,
          amount,
          balanceAfter: after.balance,
          type: action,
          relatedId,
          operatorId,
          description: `${bucketId ? '收回' : '发放'}积分 · ${source}`,
          idempotencyKey: auditId,
        },
      })
      await tx.opsAuditLog.create({
        data: {
          id: auditId,
          scope: adjustmentScope,
          action,
          operatorUserId: operatorId,
          targetType: 'user',
          targetId: userId,
          reason,
          beforeJson: { balance: before, remaining },
          afterJson: {
            name: target.name,
            operator: operator.name,
            source,
            redemption,
            bucketId: relatedId,
            points,
            remaining: bucketId ? Number((remaining - points).toFixed(4)) : points,
            balance: cnyToPoints(Number(after.balance)),
            transactionId: entry.id,
          },
        },
      })
      return { idempotent: false, auditId }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  )
}
