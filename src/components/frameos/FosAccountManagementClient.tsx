'use client'

import { accountIdentity } from '@/lib/account/identity'
import { memberControls, defaultControls, trashRights, type MemberControls } from '@/lib/account/member-controls'
import { confirmAction } from '@/lib/ui/feedback'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { AppIcon } from '@/components/ui/icons'
import { cnyToPoints } from '@/lib/billing/credit-policy'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import type { AccountCredits } from '@/lib/account/credits'
import { filterSubaccountsByQuery } from '@/lib/account/subaccount-search'
import { SubaccountSearchInput } from './SubaccountSearchInput'
import { createCreditIdempotencyKey, notifyBalanceChanged, subscribeBalanceChanges } from '@/lib/billing/client'
import { createLatestRequestTracker } from '@/lib/api/latest-request'
import {
  type AccountRole,
  type AccountStatus,
} from '@/lib/account/permissions'
import {
  emptyModelUsageSummary,
  type ModelUsageSummary,
} from '@/lib/platform-services/model-type-usage'
import { FosShell } from './FosShell'
import { TeamManagementTabs } from './TeamManagementTabs'
import './team-accounts.css'
import { TeamInviteCodesModal } from '@/components/team/TeamInviteCodesModal'
import { canAccessTeamWorkspaceManagement } from '@/lib/account/hierarchy'
import {
  AccountDialog,
  CreditLedgerDialog,
  CreditOperationDialog,
  DailyUsageCell,
  AccountCapabilitiesNotice,
  BulkAllocateDialog,
} from './FosAccountManagementParts'
import type { DailyUsagePayload } from '@/lib/billing/daily-limit'
import type { PointMode } from '@/lib/billing/point-mode'
import { AccountConcurrencyModal, type AccountConcurrencyTarget } from '@/components/admin/AccountConcurrencyModal'
import type { UserConcurrencyPolicy } from '@/lib/workflow-concurrency'
import { updateDailyUsageLimit } from '@/lib/billing/daily-limit-display'
import { dailyLimitSaveMessage } from '@/lib/billing/daily-limit-policy'

interface ManagedAccount {
  id: string
  username: string
  role: AccountRole
  permissions?: string[]
  billingOrigin?: string
  status: AccountStatus
  projectLeader: boolean
  isPlatformAdmin: boolean
  isManager: boolean
  parentAccountId: string | null
  workspaceOwnerId: string | null
  credits: AccountCredits
  pointMode: PointMode | null
  dailyLimitPoints: number | null
  usageToday?: DailyUsagePayload | null
  createdAt: string
  updatedAt: string
  memberUntil?: number | null
  lastLoginAt: string | null
  usage: ModelUsageSummary
  managerPaid90dPoints?: number
}

interface ManagedWorkspace {
  manager: ManagedAccount
  subaccounts: ManagedAccount[]
  usage: ModelUsageSummary & { projects: number; assets: number }
}

interface AccountDraft {
  accountType: 'manager' | 'subaccount'
  managerId: string
  username: string
  password: string
  projectLeader: boolean
  status: AccountStatus
  coinCredits: string
  pointCredits: string
  dailyPointLimit: string
  memberControls?: MemberControls
  memberUntil?: number | null
  extendDays?: string
  pointMode: PointMode
}

const points = (value: number) => value.toLocaleString('zh-CN', {maximumFractionDigits: 6})

function MemberPolicySummary({account}: {account: ManagedAccount}) {
  const viewer = memberControls(account.permissions).viewer || (account.memberUntil ?? Infinity) <= Date.now()
  const rights = trashRights({actorId:account.id, isManagement:false, projectLeader:account.projectLeader, accountPermissions:account.permissions})
  const price = account.billingOrigin === 'b2b_managed' ? '优先使用本团队协议价，未配置时使用零售价' : account.billingOrigin === 'self_serve' ? '自助版零售价' : '按所属工作区定价'
  return <div className="w-full min-w-0 text-xs leading-5 text-[var(--fos-text-2)]">
    <strong>成员权限与计费</strong> · {accountIdentity(account)}
    {account.memberUntil != null && <span> · {account.memberUntil <= Date.now() ? '已到期' : '到期转只读'} {new Date(account.memberUntil).toLocaleString('zh-CN')}</span>}
    {account.status !== 'active' ? <p>账号已停用</p> : viewer ? <p>仅可查看授权内容，不能编辑、生成或删除。</p> : <>
      <p>{account.projectLeader ? '可立项和管理项目成员' : '仅参与获授权项目'} · {rights.own ? '可删除本人素材' : '不能删除素材'}{rights.shared && '、他人项目素材'}{rights.bulk && ' · 可批量删除'}，仍受引用保护。</p>
      <p>{price} · {account.pointMode === 'allocated' ? '仅用本人积分' : '本人不足时由管理员补足'} · {account.dailyLimitPoints == null ? '每日不限额' : account.dailyLimitPoints === 0 ? '禁止生成' : `每日上限 ${account.dailyLimitPoints} 积分`}</p>
    </>}
  </div>
}

const NEW_ACCOUNT_DRAFT: AccountDraft = {
  accountType: 'subaccount',
  managerId: '',
  username: '',
  password: '',
  projectLeader: false,
  memberControls: defaultControls,
  status: 'active',
  coinCredits: '0',
  pointCredits: '0',
  dailyPointLimit: 'unlimited',
  pointMode: 'allocated',
}

function formatDate(value: string | null) {
  if (!value) return '从未登录'
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Shanghai',
  })
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('zh-CN', {
    notation: value >= 100_000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(value)
}

export function FosAccountManagementClient() {
  const [expanded, setExpanded] = useState<string | null>(null)
  const { data: session } = useSession()
  const [workspace, setWorkspace] = useState<ManagedWorkspace | null>(null)
  const [loading, setLoading] = useState(true)
  const [pageError, setPageError] = useState('')
  const [pageNotice, setPageNotice] = useState('')
  const [mode, setMode] = useState<'create' | 'edit' | null>(null)
  const [target, setTarget] = useState<ManagedAccount | null>(null)
  const [draft, setDraft] = useState<AccountDraft>(NEW_ACCOUNT_DRAFT)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [creditOperation, setCreditOperation] = useState<'reclaim' | 'allocate' | null>(null)
  const [creditTarget, setCreditTarget] = useState<ManagedAccount | null>(null)
  const [ledgerTarget, setLedgerTarget] = useState<ManagedAccount | null>(null)
  const [creditRequestKey, setCreditRequestKey] = useState('')
  const [creditSaving, setCreditSaving] = useState(false)
  const [creditError, setCreditError] = useState('')
  const accountsRequests = useRef(createLatestRequestTracker())
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkAllocating, setBulkAllocating] = useState(false)
  const [bulkLeaderSaving, setBulkLeaderSaving] = useState(false)
  const [bulkSaving, setBulkSaving] = useState(false)
  const [bulkError, setBulkError] = useState('')
  const [bulkRequestKey, setBulkRequestKey] = useState('')
  const [inviteModalOpen, setInviteModalOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [concurrencyByUserId, setConcurrencyByUserId] = useState<Record<string, UserConcurrencyPolicy>>({})
  const [concurrencyTarget, setConcurrencyTarget] = useState<AccountConcurrencyTarget | null>(null)

  const canManageTeam = canAccessTeamWorkspaceManagement(session?.user)

  const loadAccounts = useCallback(async (silent = false) => {
    if (!canManageTeam) return
    const request = accountsRequests.current.begin()
    if (!silent) setLoading(true)
    setPageError('')
    try {
      const [response, concResponse] = await Promise.all([
        apiFetch(`/api/admin/accounts?refresh=${Date.now()}`, { cache: 'no-store' }),
        apiFetch('/api/admin/accounts/concurrency', { cache: 'no-store' }).catch(() => null),
      ])
      if (!response.ok) throw new Error(await readApiErrorMessage(response, '获取子账号失败'))
      const payload = await response.json() as { workspaces?: ManagedWorkspace[] }
      const concPayload = concResponse && concResponse.ok
        ? (await concResponse.json().catch(() => null) as { items?: Array<{ id?: string; concurrency?: UserConcurrencyPolicy }> } | null)
        : null
      if (!accountsRequests.current.isCurrent(request)) return
      setWorkspace(Array.isArray(payload.workspaces) ? payload.workspaces[0] || null : null)
      if (Array.isArray(concPayload?.items)) {
        const nextMap: Record<string, UserConcurrencyPolicy> = {}
        for (const item of concPayload.items) {
          if (item?.id && item.concurrency) nextMap[item.id] = item.concurrency
        }
        setConcurrencyByUserId(nextMap)
      }
    } catch (error) {
      if (!accountsRequests.current.isCurrent(request)) return
      setPageError(error instanceof Error ? error.message : '获取子账号失败')
    } finally {
      if (accountsRequests.current.isCurrent(request)) setLoading(false)
    }
  }, [canManageTeam])

  useEffect(() => { void loadAccounts() }, [loadAccounts])
  useEffect(() => {
    const requests = accountsRequests.current
    const refresh = () => void loadAccounts(true)
    const unsubscribe = subscribeBalanceChanges(refresh)
    window.addEventListener('focus', refresh)
    return () => { unsubscribe(); window.removeEventListener('focus', refresh); requests.invalidate() }
  }, [loadAccounts])

  const openCreate = () => {
    setTarget(null)
    setDraft({
      ...NEW_ACCOUNT_DRAFT,
      managerId: workspace?.manager.id || '',
    })
    setDialogError('')
    setMode('create')
  }

  const openEdit = (account: ManagedAccount) => {
    setTarget(account)
    setDraft({
      accountType: 'subaccount',
      managerId: workspace?.manager.id || '',
      username: account.username,
      password: '',
      projectLeader: account.projectLeader,
      memberControls: memberControls(account.permissions),
      memberUntil: account.memberUntil,
      status: account.status,
      coinCredits: String(account.credits.coins),
      pointCredits: String(account.credits.points),
      dailyPointLimit: account.dailyLimitPoints === null ? 'unlimited' : String(account.dailyLimitPoints),
      pointMode: account.pointMode ?? 'unlimited',
    })
    setDialogError('')
    setMode('edit')
  }

  const submit = async () => {
    setSaving(true)
    setDialogError('')
    try {
      const isCreate = mode === 'create'
      if (draft.pointMode === 'unlimited' && (isCreate || target?.pointMode === 'allocated') && !await confirmAction({
        title: '允许使用管理员积分？',
        message: `「${draft.username.trim()}」本人积分不足时会从管理员余额补足差额。每日积分上限仍然生效。`,
        confirmLabel: '允许补足',
      })) return
      const response = await apiFetch(
        isCreate ? '/api/admin/accounts' : `/api/admin/accounts/${target?.id || ''}`,
        {
          method: isCreate ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(isCreate ? { accountType: 'subaccount' } : {}),
            username: draft.username.trim(),
            projectLeader: draft.projectLeader,
            memberControls: draft.memberControls,
            expectedUpdatedAt: target?.updatedAt,
            extendMemberDays: !isCreate && draft.extendDays ? Number(draft.extendDays) : undefined,
            dailyPointLimit: draft.dailyPointLimit === 'unlimited' ? 'unlimited' : Number(draft.dailyPointLimit),
            pointMode: draft.pointMode,
            ...(!isCreate ? { status: draft.status } : {}),
            ...(draft.password ? { password: draft.password } : {}),
          }),
        },
      )
      if (!response.ok) throw new Error(await readApiErrorMessage(response, '保存子账号失败'))
      const payload = await response.json() as { account?: ManagedAccount }
      accountsRequests.current.invalidate()
      const updated = payload.account
      if (updated && !isCreate) {
        setWorkspace((current) => current ? {
          ...current,
          subaccounts: current.subaccounts.map((item) => item.id === updated.id
            ? { ...item, ...updated, usageToday: updateDailyUsageLimit(item.usageToday, updated.dailyLimitPoints) }
            : item),
        } : current)
      }
      setPageNotice(dailyLimitSaveMessage(updated?.dailyLimitPoints ?? null))
      setMode(null)
      notifyBalanceChanged()
      await loadAccounts(true)
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : '保存子账号失败')
    } finally {
      setSaving(false)
    }
  }

  const openCreditOperation = (operation: 'reclaim' | 'allocate', account: ManagedAccount) => {
    setCreditOperation(operation)
    setCreditTarget(account)
    setCreditRequestKey(createCreditIdempotencyKey(operation, account.id))
    setCreditError('')
  }

  const mutateCredits = async ({ points, note }: { points: number; note: string }) => {
    if (!creditOperation || !creditTarget || !creditRequestKey) return
    setCreditSaving(true)
    setCreditError('')
    try {
      const response = await apiFetch(`/api/admin/accounts/${creditTarget.id}/credits`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': creditRequestKey,
        },
        body: JSON.stringify({ operation: creditOperation, points, note, idempotencyKey: creditRequestKey }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, creditOperation === 'reclaim' ? '收回积分失败' : '分配积分失败'))
      }
      setCreditOperation(null)
      setCreditTarget(null)
      setCreditRequestKey('')
      notifyBalanceChanged()
      void loadAccounts(true)
    } catch (error) {
      setCreditError(error instanceof DOMException && error.name === 'TimeoutError'
        ? '积分请求超时，系统会使用同一请求编号安全重试，不会重复入账。请再次点击确认。'
        : error instanceof Error ? error.message : '积分操作失败')
    } finally {
      setCreditSaving(false)
    }
  }

  const deleteAccount = async (account: ManagedAccount) => {
    const remainingPoints = account.credits.points > 0 ? account.credits.points : 0
    if (!await confirmAction({
      title: `删除子账号「${account.username}」？`,
      message: remainingPoints > 0
        ? `该成员当前还有 ${remainingPoints.toLocaleString('zh-CN')} 积分，删除时将自动收回至你的账号。删除后该账号将无法登录，此操作不可撤销。`
        : '删除后该账号将无法登录，此操作不可撤销。',
      confirmLabel: '删除',
      danger: true,
    })) return
    setDeletingId(account.id)
    setPageError('')
    setPageNotice('')
    try {
      const response = await apiFetch(`/api/admin/accounts/${account.id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error(await readApiErrorMessage(response, '删除子账号失败'))
      const result = await response.json().catch(() => null) as { reclaimedPoints?: number } | null
      if (result?.reclaimedPoints && result.reclaimedPoints > 0) {
        setPageNotice(`已删除子账号「${account.username}」，并自动收回 ${result.reclaimedPoints.toLocaleString('zh-CN')} 积分。`)
        notifyBalanceChanged()
      }
      setSelectedIds((current) => {
        if (!current.has(account.id)) return current
        const next = new Set(current)
        next.delete(account.id)
        return next
      })
      await loadAccounts()
    } catch (error) {
      setPageError(error instanceof Error ? error.message : '删除子账号失败')
      document.querySelector('.fos-scroll')?.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setDeletingId('')
    }
  }

  const subaccounts = useMemo(() => workspace?.subaccounts || [], [workspace?.subaccounts])
  const normalizedSearchQuery = searchQuery.trim()
  const filteredSubaccounts = useMemo(
    () => filterSubaccountsByQuery(subaccounts, normalizedSearchQuery),
    [subaccounts, normalizedSearchQuery],
  )
  const visibleActiveSubaccounts = useMemo(
    () => filteredSubaccounts.filter((account) => account.status === 'active'),
    [filteredSubaccounts],
  )
  const allVisibleActiveSelected = visibleActiveSubaccounts.length > 0
    && visibleActiveSubaccounts.every((account) => selectedIds.has(account.id))
  const toggleSelectAllVisible = () => {
    if (visibleActiveSubaccounts.length === 0) return
    setSelectedIds((current) => {
      const next = new Set(current)
      if (allVisibleActiveSelected) {
        for (const account of visibleActiveSubaccounts) next.delete(account.id)
      } else {
        for (const account of visibleActiveSubaccounts) next.add(account.id)
      }
      return next
    })
  }
  const selectedAccounts = subaccounts.filter((account) => selectedIds.has(account.id))
  const openBulkAllocate = () => {
    setBulkRequestKey(crypto.randomUUID())
    setBulkError('')
    setBulkAllocating(true)
  }
  const bulkAllocate = async ({ points, note }: { points: number; note: string }) => {
    if (!bulkRequestKey) return
    setBulkSaving(true)
    setBulkError('')
    try {
      const response = await apiFetch('/api/admin/accounts/bulk-credits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': bulkRequestKey },
        body: JSON.stringify({ points, userIds: selectedAccounts.map((account) => account.id), note, idempotencyKey: bulkRequestKey }),
      })
      if (!response.ok) throw new Error(response.status === 403 ? '没有权限执行这个操作。' : await readApiErrorMessage(response, '批量分配失败'))
      const result = await response.json() as { allocated: Array<{ idempotent: boolean }> }
      const replayed = result.allocated.filter((row) => row.idempotent).length
      setPageNotice(`已给 ${result.allocated.length} 名成员各分配 ${points.toLocaleString('zh-CN')} 积分${replayed ? `（其中 ${replayed} 人之前已分配过，这次没有重复扣）` : ''}`)
      setBulkAllocating(false)
      setSelectedIds(new Set())
      notifyBalanceChanged()
      await loadAccounts(true)
    } catch (error) {
      setBulkError(error instanceof Error ? error.message : '网络异常，请重试。')
    } finally {
      setBulkSaving(false)
    }
  }
  const bulkSetLeader = async (projectLeader: boolean) => {
    if (!selectedAccounts.length || bulkLeaderSaving) return
    const verb = projectLeader ? '设为项目组长' : '取消项目组长'
    const confirmed = await confirmAction({
      title: `批量${verb}`,
      message: projectLeader
        ? `确定将所选 ${selectedAccounts.length} 名启用成员设为项目组长？设为组长后，他们可以立项、管理项目成员，并可将管理员下发到其个人钱包的积分分配给同工作区成员（不会动用管理账号或平台积分）。`
        : `确定取消所选 ${selectedAccounts.length} 名成员的项目组长身份？取消后他们将不再拥有组长管理及积分分发权限。`,
      confirmLabel: `确认${verb}`,
      cancelLabel: '取消',
    })
    if (!confirmed) return
    setBulkLeaderSaving(true)
    setPageError('')
    try {
      const response = await apiFetch('/api/workspace/team-overview/batch-leader', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userIds: selectedAccounts.map((account) => account.id),
          projectLeader,
        }),
      })
      if (!response.ok) {
        throw new Error(response.status === 403 ? '没有权限执行这个操作。' : await readApiErrorMessage(response, `批量${verb}失败`))
      }
      const result = await response.json() as { updatedCount: number; skippedCount: number }
      const skippedText = result.skippedCount ? `（其中 ${result.skippedCount} 人原本已符合目标状态，未重复变更）` : ''
      setPageNotice(`已将 ${result.updatedCount} 名成员${verb}${skippedText}`)
      setSelectedIds(new Set())
      await loadAccounts(true)
    } catch (error) {
      setPageError(error instanceof Error ? error.message : '网络异常，请重试。')
    } finally {
      setBulkLeaderSaving(false)
    }
  }
  const toggleSelected = (id: string) => setSelectedIds((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  return (
    <FosShell activeKey="accounts">
      <div className="fos-scroll">
        <section className="mx-auto w-full max-w-[1180px] px-3 py-6 sm:px-6">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-[24px] font-bold text-[var(--fos-text-1)]">团队管理</h1>

            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="fos-btn fos-btn-ghost" data-testid="team-invite-codes-open" onClick={() => setInviteModalOpen(true)}>
                <AppIcon name="link" className="h-4 w-4" />通过邀请码拉人
              </button>
              <button type="button" className="fos-btn fos-btn-primary" onClick={openCreate}>
                <AppIcon name="plus" className="h-4 w-4" />添加子账号
              </button>
            </div>
          </div>

          <TeamManagementTabs active="members" />

          <div className="mb-4 grid grid-cols-2 gap-4 rounded-2xl border border-[var(--fos-border-soft)] bg-[var(--fos-bg-2)] p-5 sm:grid-cols-4">
            {[
              ['我的可用积分', points(workspace?.manager.credits.points || 0)],
              ['成员可用积分', points(subaccounts.reduce((sum, account) => sum + account.credits.points, 0))],
              ['团队成员', subaccounts.length],
              ['作品 / 资产', `${workspace?.usage.projects || 0} / ${workspace?.usage.assets || 0}`],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0 text-xs text-[var(--fos-text-3)]">{label}
                <strong className="mt-1 block break-all text-lg tabular-nums text-[var(--fos-text-1)]">{value}</strong>
              </div>
            ))}
          </div>
          <details className="mb-4 text-xs text-[var(--fos-text-3)]">
            <summary className="cursor-pointer">模型用量与积分规则</summary>
            <div className="my-3 flex flex-wrap gap-4">{(workspace?.usage.byType || emptyModelUsageSummary().byType).map(row => <span key={row.type}>{row.label} {points(cnyToPoints(row.cost))} 积分</span>)}</div>
            <p className="mb-3 leading-5">无限积分模式下，成员余额不足时由管理账号补足。分配积分模式下，成员只能使用自己的余额。每日额度为 0 时禁止生成。</p>
            <AccountCapabilitiesNotice />
          </details>
          {pageNotice ? <div role="status" className="mb-4 rounded-[9px] border border-[var(--fos-success)]/25 bg-[var(--fos-success-soft)] px-4 py-3 text-[12px] text-[var(--fos-success)]">{pageNotice}</div> : null}

          {pageError ? (
            <div className="mb-4 flex items-center justify-between rounded-[9px] border border-[var(--fos-danger)]/25 bg-[var(--fos-danger-soft)] px-4 py-3 text-[12px] text-[var(--fos-danger-text)]">
              <span>{pageError}</span>
              <button type="button" className="underline" onClick={() => void loadAccounts()}>重试</button>
            </div>
          ) : null}

          <section className="fos-accounts-card overflow-hidden rounded-[12px] border border-[var(--fos-border-mid)] bg-[var(--fos-bg-2)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--fos-border-soft)] px-5 py-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-[13px] font-bold text-[var(--fos-text-1)]">{workspace?.manager.username || '当前管理账号'}的子账号</h2>

              </div>
              <div className="fos-accounts-toolbar flex flex-wrap items-center gap-2.5">
                <SubaccountSearchInput
                  value={searchQuery}
                  onChange={setSearchQuery}
                  totalCount={subaccounts.length}
                  filteredCount={filteredSubaccounts.length}
                />
                <button type="button" className="fos-btn fos-btn-ghost" disabled={!visibleActiveSubaccounts.length} onClick={toggleSelectAllVisible}>{allVisibleActiveSelected ? '取消全选' : '全选启用成员'}（{visibleActiveSubaccounts.length}）</button>
                <button type="button" data-testid="bulk-allocate-open" className="fos-btn fos-btn-ghost" disabled={!selectedIds.size || bulkLeaderSaving} onClick={openBulkAllocate}>批量分配（{selectedIds.size}）</button>
                <button type="button" data-testid="bulk-leader-enable" className="fos-btn fos-btn-ghost" disabled={!selectedIds.size || bulkLeaderSaving} onClick={() => void bulkSetLeader(true)}>设为组长（{selectedIds.size}）</button>
                <button type="button" data-testid="bulk-leader-disable" className="fos-btn fos-btn-ghost" disabled={!selectedIds.size || bulkLeaderSaving} onClick={() => void bulkSetLeader(false)}>取消组长（{selectedIds.size}）</button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <div className="fos-accounts-table w-full">
                <div className="fos-accounts-head member-grid">
                  <span className="flex items-center"><input type="checkbox" className="accent-[var(--fos-primary)] cursor-pointer disabled:cursor-not-allowed" data-testid="account-select-all" aria-label="全选启用子账号" checked={allVisibleActiveSelected} disabled={visibleActiveSubaccounts.length === 0} onChange={toggleSelectAllVisible} /></span><span>成员</span><span>个人积分</span><span>近90天代付</span><span>今日用量 / 额度</span>
                  <span className="text-right">操作</span>
                </div>
                {loading ? (
                  <div className="px-5 py-12 text-center text-[11px] text-[var(--fos-text-4)]">正在加载子账号…</div>
                ) : subaccounts.length === 0 ? (
                  <div className="px-5 py-12 text-center text-[11px] text-[var(--fos-text-4)]">当前工作区还没有子账号</div>
                ) : filteredSubaccounts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2.5 px-5 py-12 text-center text-[12px] text-[var(--fos-text-3)]" data-testid="account-search-empty">
                    <span>没有匹配「{normalizedSearchQuery}」的子账号</span>
                    <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" data-testid="account-search-reset" onClick={() => setSearchQuery('')}>
                      清空搜索
                    </button>
                  </div>
                ) : filteredSubaccounts.map((account) => (
                    <div key={account.id} className="fos-accounts-row member-grid">
                      <input type="checkbox" className="accent-[var(--fos-primary)] cursor-pointer disabled:cursor-not-allowed" data-testid={`account-select-${account.id}`} aria-label={`选择 ${account.username}`} checked={selectedIds.has(account.id)} disabled={account.status !== 'active'} title={account.status !== 'active' ? '已停用的账号不能分配' : '选择成员'} onChange={() => toggleSelected(account.id)} />
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fos-primary-soft)] text-[var(--fos-primary-text)]"><AppIcon name="user" className="h-4 w-4" /></span>
                        <div className="min-w-0"><strong className="block truncate" title={account.username}>{account.username}</strong>
                          <small>{accountIdentity(account)} · <span className={account.status === 'active' ? 'text-[var(--fos-success)]' : ''}>{account.status === 'active' ? '启用' : '停用'}</span></small>
                        </div>
                      </div>
                      <div data-label="个人积分"><strong>{points(account.credits.points)}</strong>
                        <small>{account.pointMode === 'allocated' ? '分配积分' : '无限积分'}</small>
                      </div>
                      <div data-label="近90天代付" title={points(account.managerPaid90dPoints || 0)}>{formatNumber(account.managerPaid90dPoints || 0)}</div>
                      <div data-label="今日额度"><DailyUsageCell usage={account.usageToday} /></div>
                      <div className="member-actions">
                        <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" onClick={() => setLedgerTarget(account)}>流水</button>
                        <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" onClick={() => openCreditOperation('allocate', account)}>分配</button>
                        <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" aria-expanded={expanded === account.id} onClick={() => setExpanded(expanded === account.id ? null : account.id)}>{expanded === account.id ? '收起' : '管理'}</button>
                      </div>
                      {expanded === account.id && <div className="member-detail">
                      <MemberPolicySummary account={account} />
                      <span>最后登录 {formatDate(account.lastLoginAt)}</span>
                      <span className="flex items-center gap-2" data-testid={`subaccount-concurrency-cell-${account.id}`}>
                        {(() => {
                          const c = concurrencyByUserId[account.id] ?? { analysis: 5, image: 5, video: 5, voice: 5, cap: 10 }
                          return (
                            <>
                              <span className="text-[11px] font-medium tabular-nums text-[var(--fos-text-2)]">{c.analysis}/{c.image}/{c.video} · 上限{c.cap}</span>
                              <button type="button" data-testid={`subaccount-concurrency-${account.id}`} className="fos-btn fos-btn-ghost fos-btn-sm w-fit" onClick={() => setConcurrencyTarget({ id: account.id, username: account.username, role: account.role, identity: accountIdentity(account), accountType: 'subaccount', managerName: workspace?.manager.username ?? null, concurrency: c })}>并发</button>
                            </>
                          )
                        })()}
                      </span>
                      <span className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] text-[var(--fos-text-2)]">
                        {(account.usage.byType || emptyModelUsageSummary().byType).map((row) => (
                          <span key={row.type}>
                            {row.label}
                            <strong className="ml-1 text-[12px] text-[var(--fos-text-1)]">{points(cnyToPoints(row.cost))} 分</strong>
                          </span>
                        ))}
                      </span>
                      <span className="ml-auto flex flex-wrap gap-2">
                        <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" disabled={account.credits.points <= 0} title="把该成员的积分收回到管理账号" onClick={() => openCreditOperation('reclaim', account)}>收回</button>
                        <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" onClick={() => openEdit(account)}>编辑与设置额度</button>
                        <button type="button" className="fos-btn fos-btn-danger fos-btn-sm" title="删除子账号" aria-label={`删除子账号 ${account.username}`} disabled={deletingId === account.id} onClick={() => void deleteAccount(account)}>
                          <AppIcon name="trash" className="h-3.5 w-3.5" />
                          {deletingId === account.id ? '删除中…' : '删除'}
                        </button>
                      </span>
                      </div>}
                    </div>
                ))}
              </div>
            </div>
          </section>
        </section>
      </div>

      {mode ? (
        <AccountDialog
          mode={mode}
          draft={draft}
          target={target}
          operatorRole="admin"
          workspaces={workspace ? [workspace] : []}
          saving={saving}
          error={dialogError}
          initialPointMode={target?.pointMode ?? 'unlimited'}
          currentPoints={target?.credits.points ?? null}
          onDraft={(next) => setDraft({ ...next, pointMode: next.pointMode ?? 'unlimited' })}
          onClose={() => setMode(null)}
          onSubmit={() => void submit()}
        />
      ) : null}
      {bulkAllocating ? (
        <BulkAllocateDialog
          targets={selectedAccounts}
          availablePoints={workspace?.manager.credits.points || 0}
          saving={bulkSaving}
          error={bulkError}
          onClose={() => { if (!bulkSaving) { setBulkAllocating(false); setBulkRequestKey('') } }}
          onRemove={(id) => toggleSelected(id)}
          onSubmit={(input) => void bulkAllocate(input)}
        />
      ) : null}
      {creditOperation && creditTarget ? (
        <CreditOperationDialog
          operation={creditOperation}
          target={creditTarget}
          sourceBalancePoints={creditOperation === 'allocate' ? workspace?.manager.credits.points : creditTarget.credits.points}
          saving={creditSaving}
          error={creditError}
          onClose={() => { if (!creditSaving) { setCreditOperation(null); setCreditTarget(null); setCreditRequestKey('') } }}
          onSubmit={(input) => void mutateCredits(input)}
        />
      ) : null}
      {ledgerTarget ? <CreditLedgerDialog target={ledgerTarget} onClose={() => setLedgerTarget(null)} /> : null}
      {inviteModalOpen ? <TeamInviteCodesModal onClose={() => { setInviteModalOpen(false); void loadAccounts(true) }} /> : null}
      <AccountConcurrencyModal open={Boolean(concurrencyTarget)} target={concurrencyTarget} onClose={() => setConcurrencyTarget(null)} onSaved={(updated) => { if (!concurrencyTarget) return; const uid = concurrencyTarget.id; setConcurrencyByUserId((prev) => ({ ...prev, [uid]: updated })); setConcurrencyTarget((prev) => (prev ? { ...prev, concurrency: updated } : null)); setPageNotice(`已更新子账号「${concurrencyTarget.username}」的并发配置（上限 ${updated.cap}）。`) }} />
    </FosShell>
  )
}
