import { Prisma } from '@prisma/client'
import { normalizeAccountCredit, normalizeAccountPointCredit } from '@/lib/account/credits'
import { cnyToPoints } from '@/lib/billing/credit-policy'
import { normalizeDailyPointLimit } from '@/lib/billing/daily-limit'
import { accountIdentity } from '@/lib/account/identity'
import { normalizePointMode } from '@/lib/billing/point-mode'
import {
  effectiveAccountPermissions,
  isManagementRole,
  isWorkspaceOwnerRole,
  normalizeAccountRole,
} from '@/lib/account/permissions'
import { memberControls, memberUntil } from '@/lib/account/member-controls'
import { deriveAccountHierarchy, normalizeOpsScopes } from '@/lib/account/hierarchy'

export const managedAccountSelect = {
  id: true,
  name: true,
  role: true,
  roleLabel: true,
  accountLayer: true,
  billingOrigin: true,
  opsScopes: true,
  status: true,
  permissions: true,
  projectLeader: true,
  workspaceOwnerId: true,
  parentAccountId: true,
  coinCredits: true,
  dailyPointLimit: true,
  pointMode: true,
  balance: { select: { balance: true } },
  createdAt: true,
  updatedAt: true,
  lastLoginAt: true,
} satisfies Prisma.UserSelect

export type ManagedAccountRecord = Prisma.UserGetPayload<{
  select: typeof managedAccountSelect
}>

export function serializeManagedAccount(account: ManagedAccountRecord) {
  const role = normalizeAccountRole(account.role)
  const isOwner = isWorkspaceOwnerRole(role)
  const hierarchy = deriveAccountHierarchy({
    role,
    accountLayer: account.accountLayer,
    billingOrigin: account.billingOrigin,
    parentAccountId: account.parentAccountId,
  })
  const opsScopes = normalizeOpsScopes(account.opsScopes)
  return {
    id: account.id,
    username: account.name,
    role,
    identity: accountIdentity(account),
    roleLabel: isOwner ? null : account.roleLabel,
    accountLayer: hierarchy.accountLayer,
    billingOrigin: hierarchy.billingOrigin,
    opsScopes,
    status: account.status === 'active' ? 'active' as const : 'disabled' as const,
    permissions: effectiveAccountPermissions(role, account.permissions, {
      accountLayer: hierarchy.accountLayer,
      billingOrigin: hierarchy.billingOrigin,
      opsScopes,
    }),
    memberUntil: memberUntil(account.permissions),
    projectLeader: !isOwner && account.projectLeader && !memberControls(account.permissions).viewer,
    isPlatformAdmin: role === 'super_admin',
    isManager: isManagementRole(role),
    parentAccountId: account.parentAccountId,
    workspaceOwnerId: isOwner ? account.id : account.workspaceOwnerId,
    credits: {
      coins: normalizeAccountCredit(account.coinCredits),
      points: normalizeAccountPointCredit(
        account.balance ? cnyToPoints(Number(account.balance.balance)) : 0,
      ),
    },
    // 每日用量上限（积分），null 表示不限制。
    dailyLimitPoints: normalizeDailyPointLimit(account.dailyPointLimit),
    ...(isManagementRole(role) ? { sponsored: account.pointMode === 'sponsored' } : {}),
    pointMode: isManagementRole(role) ? null : normalizePointMode(account.pointMode),
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
    lastLoginAt: account.lastLoginAt?.toISOString() || null,
  }
}

export function isDirectSubaccountOf(
  account: Pick<ManagedAccountRecord, 'parentAccountId' | 'workspaceOwnerId'>,
  managerId: string,
) {
  return account.parentAccountId === managerId || account.workspaceOwnerId === managerId
}
