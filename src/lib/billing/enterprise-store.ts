import { prisma } from '@/lib/prisma'
import { effective, type Assignment } from './enterprise-plan'
import { enterpriseRates } from './enterprise-context'

export const pricingScope = 'enterprise_pricing_v1'
export const customerWhere = {
  role: 'admin',
  accountLayer: 'team_admin',
  billingOrigin: 'b2b_managed',
  status: { not: 'deleted' },
}
export const latestFirst = { createdAt: 'desc' } as const
export function published(row: { id: string; afterJson: unknown } | null) {
  if (!row) return null
  const record = row.afterJson as Assignment
  const plan = effective(record)
  return plan.base.mode === 'retail' && !Object.keys(plan.overrides).length ? null : { id: row.id, plan }
}
export async function customerPrice(userId: string) {
  // Workspaces are authoritative, even when the sub-account pays from its own balance.
  const [user] = await prisma.user.findMany({
    where: { id: userId },
    select: { id: true, workspaceOwnerId: true, parentAccountId: true, accountLayer: true, billingOrigin: true },
  })
  if (user?.billingOrigin !== 'b2b_managed') return null
  const owner =
    user.accountLayer === 'team_member'
      ? (user.workspaceOwnerId || user.parentAccountId)
      : user.accountLayer === 'team_admin'
        ? user.id
        : null
  if (!owner) return null
  return published(
    await prisma.opsAuditLog.findFirst({
      where: { scope: pricingScope, targetType: 'team', targetId: owner },
      orderBy: latestFirst,
      select: { id: true, afterJson: true },
    }),
  )
}
export async function frozenPrice(version: unknown) {
  if (version === undefined || version === null) return null
  if (typeof version !== 'string') throw new Error('无效的客户价格版本')
  const row = await prisma.opsAuditLog.findFirst({
    where: { id: version, scope: pricingScope, targetType: 'team' },
    select: { id: true, afterJson: true },
  })
  if (!row) throw new Error('找不到原冻结价格版本，暂停结算。')
  return published(row)
}
export async function withCustomerPrice<T>(owner: string, calculate: () => T) {
  const current = await customerPrice(owner)
  return enterpriseRates.run(current?.plan ?? null, calculate)
}
