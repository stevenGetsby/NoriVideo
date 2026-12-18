import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { ApiError } from '@/lib/api-errors'
import { isInternalBalanceTransactionRecord } from '@/lib/workspace/internal-record-visibility'
import { enterpriseCatalog } from './enterprise-catalog'
import { customerWhere, latestFirst, pricingScope } from './enterprise-store'
import { effective, preview, type Assignment, type Template, type Rate } from './enterprise-plan'

const rule = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('retail') }).strict(),
  z.object({ mode: z.literal('cost') }).strict(),
  z.object({ mode: z.literal('discount'), value: z.number().min(0.01).max(10) }).strict(),
  z.object({ mode: z.literal('plus'), value: z.number().min(0).max(10000) }).strict(),
  z.object({ mode: z.literal('fixed'), value: z.number().min(0.000001).max(10000000) }).strict(),
])
const overrides = z.record(z.string().max(512), rule)
const plan = z
  .object({ base: rule, overrides })
  .strict()
  .refine((p) => p.base.mode !== 'fixed')
const input = z
  .object({
    reason: z.string().trim().min(1).max(200),
    version: z.string(),
    catalog: z.string(),
    confirmed: z.boolean(),
    plan,
    local: overrides,
    template: z.string().max(80),
    targets: z.array(z.object({ id: z.string().min(1).max(191), version: z.string() })).max(200),
    name: z.string().trim().max(60),
    disabled: z.boolean(),
  })
  .strict()
function invalid(message: string): never {
  throw new ApiError('INVALID_PARAMS', { message })
}
function catalog() {
  const data = enterpriseCatalog()
  return { ...data, catalog: createHash('sha256').update(JSON.stringify(data)).digest('hex') }
}
export function checkPrices(a: Assignment, rates: Rate[], confirmed: boolean) {
  const p = effective(a)
  const models = new Set(rates.map((r) => r.model)),
    keys = new Set(rates.map((r) => r.key))
  for (const [k, v] of Object.entries({ ...p.overrides, ...a.local })) {
    if (!keys.has(k) && (!models.has(k) || v.mode === 'fixed'))
      invalid('协议价请按具体计价单位填写，已下架规格请移除。')
  }
  if (!rates.length) invalid('无法加载模型价格。')
  for (const r of rates) {
    const amount = preview(p, r)
    if (!amount) invalid(`${r.label} 缺少采购报价，请单独设置。`)
    if ((r.cost === null || amount < r.cost) && !confirmed) invalid('存在低于成本或成本未知的规格，请确认风险。')
  }
}
export async function publishPrice(operatorUserId: string, body: unknown) {
  const parsed = input.safeParse(body)
  if (!parsed.success) invalid('请检查方案、价格、发布原因与客户数量。')
  const b = parsed.data,
    team = !!b.targets.length,
    template = b.template || randomUUID()
  if (!team && (!b.name || Object.keys(b.local).length)) invalid('请填写模板名并合并客户例外。')
  if (new Set(b.targets.map((t) => t.id)).size !== b.targets.length) invalid('重复客户。')
  const data = catalog()
  if (data.catalog !== b.catalog) invalid('模型报价有变化，请刷新预览。')
  return prisma.$transaction(
    async (tx) => {
      const ids = [operatorUserId, ...b.targets.map((t) => t.id)].sort()
      for (const id of ids) await tx.$queryRaw`SELECT id FROM user WHERE id=${id} FOR UPDATE`
      if (!(await tx.user.findFirst({ where: { id: operatorUserId, status: 'active', role: 'super_admin' } })))
        throw new ApiError('FORBIDDEN')
      if (
        team &&
        (await tx.user.count({
          where: { ...customerWhere, parentAccountId: operatorUserId, id: { in: b.targets.map((t) => t.id) } },
        })) !== b.targets.length
      )
        throw new ApiError('FORBIDDEN')
      async function current(targetType: string, targetId: string, version: string) {
        const last = await tx.opsAuditLog.findFirst({
          where: { scope: pricingScope, targetType, targetId },
          orderBy: latestFirst,
        })
        if (last && last.operatorUserId !== operatorUserId) throw new ApiError('FORBIDDEN')
        if ((last?.id || '') !== version) invalid('方案已更新，请刷新后重新预览。')
        return last
      }
      const prior = await current('template', template, b.version)
      const shared = prior?.afterJson as Template | undefined
      if (b.template && !shared) invalid('找不到原模板。')
      if (team && shared?.disabled) invalid('模板已停用。')
      const assignment: Assignment = {
        template: b.template,
        plan: team && shared ? shared.plan : b.plan,
        local: b.local,
      }
      if (team || !b.disabled) checkPrices(assignment, data.rates, b.confirmed)
      const targetType = team ? 'team' : 'template'
      for (const t of team ? b.targets : [{ id: template, version: b.version }]) {
        const old = team ? await current(targetType, t.id, t.version) : prior
        const after = team ? assignment : { name: b.name, plan: b.plan, disabled: b.disabled }
        await tx.opsAuditLog.create({
          data: {
            operatorUserId,
            scope: pricingScope,
            targetType,
            targetId: t.id,
            action: team ? 'publish' : b.disabled ? 'disable' : 'save',
            reason: b.reason,
            createdAt: new Date(Math.max(Date.now(), (old?.createdAt.getTime() ?? 0) + 1)),
            ...(old?.afterJson ? { beforeJson: old.afterJson } : {}),
            afterJson: {
              ...after,
              catalog: b.catalog,
              confirmed: b.confirmed,
              templateVersion: team ? b.version : '',
            },
          },
        })
      }
      return { success: true }
    },
    { isolationLevel: 'ReadCommitted', timeout: 30000 },
  )
}
export async function priceDashboard(operator: string) {
  const accounts = await prisma.user.findMany({
    where: { ...customerWhere, parentAccountId: operator },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })
  const ids = accounts.map((t) => t.id)
  const [history, members] = await Promise.all([
    prisma.opsAuditLog.findMany({ where: { scope: pricingScope, operatorUserId: operator }, orderBy: latestFirst }),
    prisma.user.groupBy({
      by: ['workspaceOwnerId'],
      where: { workspaceOwnerId: { in: ids }, id: { notIn: ids }, status: { not: 'deleted' } },
      _count: true,
    }),
  ])
  const latest = new Map<string, (typeof history)[number]>()
  for (const h of history) if (!latest.has(h.targetId)) latest.set(h.targetId, h)
  return {
    ...catalog(),
    accounts: accounts.map((t) => ({
      ...t,
      members: members.find((m) => m.workspaceOwnerId === t.id)?._count || 0,
      version: latest.get(t.id)?.id || '',
      current: latest.get(t.id)?.afterJson,
    })),
    templates: [...latest.values()]
      .filter((t) => t.targetType === 'template')
      .map((t) => ({ id: t.targetId, version: t.id, ...(t.afterJson as Template) })),
    history,
  }
}
export async function teamResults(operator: string, id: string) {
  if (!(await prisma.user.findFirst({ where: { ...customerWhere, id, parentAccountId: operator } })))
    throw new ApiError('FORBIDDEN')
  const users = await prisma.user.findMany({
    where: { OR: [{ id }, { workspaceOwnerId: id }, { workspaceOwnerId: null, parentAccountId: id }] },
    select: { id: true },
  })
  const who = { in: users.map((u) => u.id) }
  const wallets = await prisma.userBalance.aggregate({
    where: { userId: who },
    _sum: { balance: true, frozenAmount: true },
  })
  const orders = await prisma.paymentOrder.findMany({
    where: {
      actorId: who,
      status: { in: ['settled', 'refunded'] },
      provider: { not: 'mock' },
      paidAt: { not: null },
    },
    select: { payableFen: true, refunds: { where: { status: 'succeeded' }, select: { amountFen: true } } },
  })
  const grants = await prisma.balanceTransaction.aggregate({
    where: { userId: who, type: 'recharge', operatorId: operator, externalOrderId: null, amount: { gt: 0 } },
    _sum: { amount: true },
  })
  const amounts = await prisma.balanceTransaction.groupBy({
    by: ['type'],
    where: { userId: who, type: { in: ['recharge', 'platform_cover', 'platform_reclaim'] } },
    _sum: { amount: true },
  })
  let cursor: string | undefined,
    spent = 0,
    known = 0,
    cost = 0,
    missing = 0,
    count = 0
  for (;;) {
    const rows = await prisma.balanceTransaction.findMany({
      where: { userId: who, type: 'consume', amount: { lt: 0 }, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, taskType: true, description: true, billingMeta: true, amount: true },
      orderBy: { id: 'asc' },
      take: 2000,
    })
    for (const row of rows) {
      if (isInternalBalanceTransactionRecord(row)) continue
      const n = -Number(row.amount)
      spent += n
      count++
      let c: unknown
      try {
        c = JSON.parse(row.billingMeta || '{}')?.upstreamCost
      } catch {
        /* legacy */
      }
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        known += n
        cost += c
      } else missing++
    }
    if (rows.length < 2000) break
    cursor = rows[rows.length - 1].id
  }
  return {
    grants: Number(grants._sum.amount),
    paid: orders.reduce((s, o) => s + Math.max(0, o.payableFen - o.refunds.reduce((n, r) => n + r.amountFen, 0)), 0) / 100,
    balance: Number(wallets._sum.balance),
    frozen: Number(wallets._sum.frozenAmount),
    spent,
    cost,
    known,
    margin: known - cost,
    missing,
    count,
    ...Object.fromEntries(amounts.map((a) => [a.type, Number(a._sum.amount)])),
  }
}
