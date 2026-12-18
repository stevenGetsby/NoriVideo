import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ApiError } from '@/lib/api-errors'
import { isInternalBalanceTransactionRecord } from '@/lib/workspace/internal-record-visibility'
import { lockUsersForBillingInTx } from '@/lib/billing/credit-buckets'

export function invitePath(id: string, parents: Map<string, string | null>) {
  const path: string[] = []
  const seen = new Set([id])
  let current = parents.get(id)
  while (current) {
    if (seen.has(current)) return { path, cycle: true }
    seen.add(current)
    path.unshift(current)
    current = parents.get(current)
  }
  return { path, cycle: false }
}

export async function channelReport() {
  const [people, codes, batches, links, refs, dealers, orders, commissions, changes, operations, gifts] =
    await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          name: true,
          phoneMasked: true,
          status: true,
          accountLayer: true,
          workspaceOwnerId: true,
          parentAccountId: true,
          inviteIssuerEnabled: true,
          createdAt: true,
          accessUnlockedAt: true,
          accessExpiresAt: true,
          balance: { select: { balance: true } },
        },
      }),
      prisma.platformAccessInviteCode.findMany({
        select: {
          id: true,
          code: true,
          label: true,
          issuerUserId: true,
          fixedOwnerUserId: true,
          status: true,
          redeemedByUserId: true,
          redeemedAt: true,
          expiresAt: true,
          maxUses: true,
          usedCount: true,
          updatedAt: true,
        },
      }),
      prisma.inviteBatch.findMany({ orderBy: { id: 'desc' } }),
      prisma.platformAccessInviteRedemption.findMany({
        select: {
          redeemedByUserId: true,
          issuerUserId: true,
          codeId: true,
          batchId: true,
          redeemedAt: true,
          studentNote: true,
          bonusPoints: true,
        },
      }),
      prisma.referralAttribution.findMany({
        select: {
          referredUserId: true,
          track: true,
          status: true,
          referrerUserId: true,
          dealerUserId: true,
          boundAt: true,
          lockExpiresAt: true,
        },
      }),
      prisma.dealerProfile.findMany({
        select: { userId: true, parentDealerUserId: true, level: true, status: true },
      }),
      prisma.paymentOrder.findMany({
        where: { status: { in: ['settled', 'refunded'] } },
        select: {
          id: true,
          actorId: true,
          orderNo: true,
          payableFen: true,
          status: true,
          paidAt: true,
          planCode: true,
          provider: true,
          referralCodeSnapshot: true,
          refunds: { where: { status: 'succeeded' }, select: { amountFen: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.commissionLedger.findMany({
        select: {
          id: true,
          orderId: true,
          dealerUserId: true,
          tier: true,
          entryKind: true,
          basisFen: true,
          rateBps: true,
          amountCny: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.referralAttributionAudit.findMany({
        select: {
          id: true,
          referredUserId: true,
          fromReferrerUserId: true,
          toReferrerUserId: true,
          action: true,
          createdAt: true,
          reason: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.opsAuditLog.findMany({
        where: {
          OR: [
            { scope: 'invite_channels' },
            { scope: 'platform_admin', action: { in: ['invite_issuer_grant', 'invite_issuer_revoke'] } },
          ],
        },
        select: {
          targetId: true,
          targetType: true,
          operatorUserId: true,
          createdAt: true,
          reason: true,
          action: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.creditGrantBucket.groupBy({
        by: ['userId'],
        where: { sourceType: { in: ['admin_grant', 'signup_trial', 'referral_bonus'] } },
        _sum: { initialPoints: true },
      }),
    ])
  const spend = new Map<string, number>()
  let cursor: string | undefined
  for (;;) {
    const page: {
      id: string
      userId: string
      amount: Prisma.Decimal
      taskType: string | null
      description: string | null
      billingMeta: string | null
    }[] = await prisma.balanceTransaction.findMany({
      where: { type: 'consume', ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: 2000,
      select: { id: true, userId: true, amount: true, taskType: true, description: true, billingMeta: true },
    })
    for (const row of page)
      if (!isInternalBalanceTransactionRecord(row))
        spend.set(row.userId, (spend.get(row.userId) || 0) + Math.round(Math.abs(Number(row.amount)) * 1e6))
    if (page.length < 2000) break
    cursor = page[page.length - 1].id
  }
  const byUser = new Map(links.map((row) => [row.redeemedByUserId, row]))
  for (const code of codes)
    if (code.redeemedByUserId && code.redeemedAt && !byUser.has(code.redeemedByUserId))
      byUser.set(code.redeemedByUserId, {
        redeemedByUserId: code.redeemedByUserId,
        issuerUserId: code.issuerUserId,
        codeId: code.id,
        batchId: null,
        redeemedAt: code.redeemedAt,
        studentNote: null,
        bonusPoints: 0,
      })
  const parents = new Map([...byUser].map(([id, row]) => [id, row.issuerUserId]))
  const attribution = new Map(refs.map((r) => [r.referredUserId, r]))
  const partners = new Map(dealers.map((d) => [d.userId, d]))
  const codeMap = new Map(codes.map((c) => [c.id, c]))
  const batchMap = new Map(batches.map((b) => [b.id, b]))
  const giftMap = new Map(gifts.map((g) => [g.userId, Number(g._sum.initialPoints)]))
  const paid = new Map<string, number>()
  for (const order of orders) {
    if (order.provider === 'mock') continue
    const refunded = order.refunds.reduce((sum, r) => sum + r.amountFen, 0)
    const net = Math.max(0, order.payableFen - refunded)
    if (net > 0) paid.set(order.actorId, (paid.get(order.actorId) || 0) + net)
  }
  const names = new Map(people.map((p) => [p.id, p.name]))
  const name = (id: string | null) => (id ? names.get(id) || `未知账号 ${id.slice(-6)}` : '—')
  const notes = new Map<string, string>()
  for (const row of operations)
    if (row.action === 'note' && !notes.has(row.targetId)) notes.set(row.targetId, row.reason || '')
  const rows = people.map((person) => {
    const id = person.id,
      link = byUser.get(id),
      ref = attribution.get(id),
      dealer = partners.get(id)
    const { path, cycle } = invitePath(id, parents)
    const problems: string[] = []
    if (link && !link.issuerUserId) problems.push('发码人未记录')
    if (cycle) problems.push('循环邀请')
    if (path.some((p) => !names.has(p))) problems.push('上级账号缺失')
    if (link && !codeMap.has(link.codeId)) problems.push('原码缺失')
    if (link?.batchId && batchMap.get(link.batchId)?.codeId !== link.codeId) problems.push('批次不匹配')
    if (ref?.dealerUserId && link?.issuerUserId && ref.dealerUserId !== link.issuerUserId)
      problems.push('发码人与分销商不同')
    if (ref?.dealerUserId && !partners.has(ref.dealerUserId)) problems.push('分销档案缺失')
    const manager = person.workspaceOwnerId || person.parentAccountId
    return {
      ...person,
      balance: person.balance ? Number(person.balance.balance) : 0,
      gifts: giftMap.get(id) || 0,
      manager: name(manager),
      path,
      cycle,
      problems,
      note: notes.get(id) || '',
      issuer: link?.issuerUserId || null,
      inviter: link ? (link.issuerUserId ? name(link.issuerUserId) : '发码人未记录') : '无核销记录',
      code: link ? codeMap.get(link.codeId)?.code || '原码缺失' : '',
      batch: link?.batchId ? `#${link.batchId} ${batchMap.get(link.batchId)?.label || ''}` : link ? '历史未分批' : '',
      link,
      channel: cycle ? '归属待核实' : path.length ? name(path[0]) : link ? '上级未记录' : '无邀请路径',
      ref,
      referrer: name(ref?.referrerUserId || null),
      dealer: name(ref?.dealerUserId || null),
      profile: dealer,
      parentDealer: name(dealer?.parentDealerUserId || null),
      paidFen: paid.get(id) || 0,
      spent: (spend.get(id) || 0) / 1e6,
    }
  })
  return {
    rows,
    codes,
    batches,
    orders,
    commissions: commissions.map((c) => ({ ...c, amountCny: Number(c.amountCny), recipient: name(c.dealerUserId) })),
    changes,
    operations,
  }
}

export async function changeChannel(operatorId: string, body: Record<string, unknown>) {
  const { action, targetId, reason, version } = body
  if (
    (action !== 'batch' && action !== 'note') ||
    typeof targetId !== 'string' ||
    !targetId ||
    typeof reason !== 'string' ||
    !reason.trim() ||
    reason.length > 120 ||
    typeof version !== 'string'
  )
    throw new ApiError('INVALID_PARAMS')
  return prisma.$transaction(
    async (tx) => {
      const code =
        action === 'batch' ? await tx.platformAccessInviteCode.findUnique({ where: { id: targetId } }) : null
      if (action === 'batch' && !code?.fixedOwnerUserId) throw new ApiError('INVALID_PARAMS')
      const userId = code?.fixedOwnerUserId || targetId
      await lockUsersForBillingInTx(tx, [operatorId, userId])
      if (
        !(await tx.user.findFirst({
          where: { id: operatorId, status: 'active', role: 'super_admin' },
          select: { id: true },
        }))
      )
        throw new ApiError('FORBIDDEN')
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, status: true, inviteIssuerEnabled: true },
      })
      if (!user || user.status === 'deleted') throw new ApiError('NOT_FOUND')
      let before: Prisma.InputJsonObject = {},
        after: Prisma.InputJsonObject = {}
      if (code) {
        if (code.issuerUserId && code.issuerUserId !== user.id)
          throw new ApiError('CONFLICT', { message: '固定码所有人和发码人不一致，请先核实。' })
        if (
          !user.inviteIssuerEnabled ||
          user.status !== 'active' ||
          code.status !== 'active' ||
          (code.expiresAt && code.expiresAt <= new Date()) ||
          code.updatedAt.toISOString() !== version
        )
          throw new ApiError('CONFLICT', { message: '请刷新并检查固定码和发码人状态。' })
        const changed = await tx.platformAccessInviteCode.updateMany({
          where: { id: code.id, updatedAt: code.updatedAt, fixedOwnerUserId: user.id },
          data: { label: reason.trim(), updatedAt: new Date() },
        })
        if (changed.count !== 1) throw new ApiError('CONFLICT')
        const batch = await tx.inviteBatch.create({
          data: {
            codeId: code.id,
            label: reason.trim(),
            expiresAt: code.expiresAt,
            trialDurationHours: code.trialDurationHours,
          },
        })
        before = { label: code.label }
        after = { batchId: batch.id, label: batch.label }
      } else {
        const old = await tx.opsAuditLog.findFirst({
          where: { scope: 'invite_channels', action, targetId },
          orderBy: { createdAt: 'desc' },
        })
        if ((old?.reason || '') !== version) throw new ApiError('CONFLICT', { message: '备注已更新，请刷新。' })
        before = { note: version }
        after = { note: reason.trim() }
      }
      await tx.opsAuditLog.create({
        data: {
          scope: 'invite_channels',
          operatorUserId: operatorId,
          targetType: code ? 'fixed_code' : 'user',
          targetId,
          reason: reason.trim(),
          action,
          beforeJson: before,
          afterJson: after,
        },
      })
      return { success: true }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  )
}
