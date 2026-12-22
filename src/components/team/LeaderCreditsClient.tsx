'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { FosShell } from '@/components/frameos/FosShell'
import { AppIcon } from '@/components/ui/icons'
import { ViewportDialogLayer } from '@/components/frameos/ViewportDialogLayer'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import { TEAM_BATCH_LIMIT } from '@/lib/account/team-limits'
import { notifyBalanceChanged } from '@/lib/billing/client'

interface LeaderSummary {
  id: string
  username: string
  identity: string
  balancePoints: number
  frozenPoints: number
}

interface LeaderMember {
  id: string
  username: string
  identity: string
  projectLeader: boolean
  pointMode: 'unlimited' | 'allocated'
  viewer: boolean
  balancePoints: number
  inSharedProject: boolean
}

interface DistributionRecord {
  id: string
  targetUserId: string | null
  targetUsername: string
  points: number
  balanceAfterPoints: number
  note: string | null
  createdAt: string
}

function formatPoints(value: number) {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
}

function formatDate(iso: string) {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return iso
  return d.toLocaleString('zh-CN', { hour12: false })
}

export function LeaderCreditsClient() {
  const [leader, setLeader] = useState<LeaderSummary | null>(null)
  const [members, setMembers] = useState<LeaderMember[]>([])
  const [history, setHistory] = useState<DistributionRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [pageError, setPageError] = useState('')
  const [pageNotice, setPageNotice] = useState('')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [modalTargets, setModalTargets] = useState<LeaderMember[] | null>(null)
  const [modalPoints, setModalPoints] = useState('')
  const [modalNote, setModalNote] = useState('')
  const [requestKey, setRequestKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [modalError, setModalError] = useState('')

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setPageError('')
    try {
      const response = await apiFetch('/api/workspace/leader-credits', { cache: 'no-store' })
      if (!response.ok) {
        throw new Error(response.status === 403 ? '只有启用的项目组长可以访问此页面。' : await readApiErrorMessage(response, '加载组长钱包失败'))
      }
      const payload = await response.json() as {
        leader: LeaderSummary
        members: LeaderMember[]
        history: DistributionRecord[]
      }
      setLeader(payload.leader)
      setMembers(payload.members)
      setHistory(payload.history)
    } catch (error) {
      setPageError(error instanceof Error ? error.message : '加载失败，请重试。')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return members
    return members.filter((member) =>
      member.username.toLowerCase().includes(q)
      || member.identity.toLowerCase().includes(q)
      || (member.inSharedProject && '同项目'.includes(q)),
    )
  }, [members, search])

  const selectedMembers = useMemo(
    () => members.filter((member) => selectedIds.has(member.id)),
    [members, selectedIds],
  )

  const allVisibleSelected = filteredMembers.length > 0 && filteredMembers.every((member) => selectedIds.has(member.id))
  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) {
        for (const member of filteredMembers) next.delete(member.id)
      } else {
        for (const member of filteredMembers) next.add(member.id)
      }
      return next
    })
  }

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const openModal = (targets: LeaderMember[]) => {
    if (!targets.length) return
    setModalTargets(targets)
    setModalPoints('')
    setModalNote('')
    setModalError('')
    setRequestKey(crypto.randomUUID())
  }

  const parsedPoints = Number(modalPoints)
  const validPoints = Number.isSafeInteger(parsedPoints) && parsedPoints > 0 && parsedPoints <= 2_000_000_000
  const targetCount = modalTargets?.length ?? 0
  const totalCost = validPoints ? parsedPoints * targetCount : 0
  const availablePoints = leader?.balancePoints ?? 0
  const remainingAfter = availablePoints - totalCost
  const canSubmit = validPoints && targetCount >= 1 && targetCount <= TEAM_BATCH_LIMIT && remainingAfter >= 0 && !saving

  const submitAllocate = async () => {
    if (!canSubmit || !modalTargets || !requestKey) return
    setSaving(true)
    setModalError('')
    try {
      const response = await apiFetch('/api/workspace/leader-credits/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey },
        body: JSON.stringify({
          userIds: modalTargets.map((target) => target.id),
          points: parsedPoints,
          note: modalNote.trim(),
          idempotencyKey: requestKey,
        }),
      })
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, '分配积分失败'))
      }
      const result = await response.json() as { allocated: Array<{ idempotent: boolean }> }
      const replayed = result.allocated.filter((row) => row.idempotent).length
      setPageNotice(`已从本人钱包向 ${result.allocated.length} 名成员各分配 ${formatPoints(parsedPoints)} 积分${replayed ? `（其中 ${replayed} 人已处理过，未重复扣款）` : ''}`)
      setModalTargets(null)
      setSelectedIds(new Set())
      notifyBalanceChanged()
      await loadData(true)
    } catch (error) {
      setModalError(error instanceof Error ? error.message : '网络异常，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <FosShell activeKey="leaderCredits">
      <div className="fos-scroll">
        <section className="mx-auto w-full max-w-[1120px] px-3 py-6 sm:px-6">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-[24px] font-bold text-[var(--fos-text-1)]">组长积分分发</h1>
              <p className="mt-1 text-[12px] text-[var(--fos-text-3)]">
                仅从本人独立钱包余额转出给同工作区启用成员，不会动用管理账号或平台积分。
              </p>
            </div>
            <button
              type="button"
              data-testid="leader-bulk-allocate-open"
              className="fos-btn fos-btn-primary"
              disabled={!selectedMembers.length}
              onClick={() => openModal(selectedMembers)}
            >
              <AppIcon name="coins" className="h-4 w-4" />
              批量分发（{selectedMembers.length}）
            </button>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-4 rounded-2xl border border-[var(--fos-border-soft)] bg-[var(--fos-bg-2)] p-5 sm:grid-cols-3">
            <div className="min-w-0 text-xs text-[var(--fos-text-3)]">
              我的可分发余额
              <strong className="mt-1 block tabular-nums text-xl text-[var(--fos-text-1)]" data-testid="leader-available-points">
                {formatPoints(leader?.balancePoints ?? 0)} 积分
              </strong>
            </div>
            <div className="min-w-0 text-xs text-[var(--fos-text-3)]">
              冻结中（不可分发）
              <strong className="mt-1 block tabular-nums text-xl text-[var(--fos-text-2)]">
                {formatPoints(leader?.frozenPoints ?? 0)} 积分
              </strong>
            </div>
            <div className="min-w-0 text-xs text-[var(--fos-text-3)]">
              可分配成员
              <strong className="mt-1 block tabular-nums text-xl text-[var(--fos-text-1)]">
                {members.length} 人
              </strong>
            </div>
          </div>

          {pageNotice ? (
            <div role="status" className="mb-4 rounded-[9px] border border-[var(--fos-success)]/25 bg-[var(--fos-success-soft)] px-4 py-3 text-[12px] text-[var(--fos-success)]">
              {pageNotice}
            </div>
          ) : null}

          {pageError ? (
            <div role="alert" className="mb-4 flex items-center justify-between rounded-[9px] border border-[var(--fos-danger)]/25 bg-[var(--fos-danger-soft)] px-4 py-3 text-[12px] text-[var(--fos-danger-text)]">
              <span>{pageError}</span>
              <button type="button" className="underline" onClick={() => void loadData()}>重试</button>
            </div>
          ) : null}

          <section className="overflow-hidden rounded-[12px] border border-[var(--fos-border-mid)] bg-[var(--fos-bg-2)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--fos-border-soft)] px-5 py-4">
              <h2 className="text-[13px] font-bold text-[var(--fos-text-1)]">工作区成员</h2>
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="search"
                  className="fos-input h-9 w-56 text-[12px]"
                  placeholder="搜索用户名 / 身份"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" disabled={!filteredMembers.length} onClick={toggleSelectAll}>
                  {allVisibleSelected ? '取消全选' : '全选'}（{filteredMembers.length}）
                </button>
              </div>
            </div>
            {loading ? (
              <div className="px-5 py-12 text-center text-[12px] text-[var(--fos-text-4)]">正在加载成员列表…</div>
            ) : filteredMembers.length === 0 ? (
              <div className="px-5 py-12 text-center text-[12px] text-[var(--fos-text-4)]">暂无可分配成员</div>
            ) : (
              <div className="divide-y divide-[var(--fos-border-soft)]">
                {filteredMembers.map((member) => (
                  <div key={member.id} className="grid grid-cols-[28px_1fr_140px_130px_90px] items-center gap-3 px-5 py-3.5 text-[12px]">
                    <input
                      type="checkbox"
                      aria-label={`选择 ${member.username}`}
                      className="accent-[var(--fos-primary)] cursor-pointer"
                      checked={selectedIds.has(member.id)}
                      onChange={() => toggleOne(member.id)}
                    />
                    <div className="min-w-0">
                      <strong className="block truncate text-[var(--fos-text-1)]">
                        {member.username}
                        {member.inSharedProject ? <span className="ml-2 rounded bg-[var(--fos-primary-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fos-primary-text)]">同项目</span> : null}
                      </strong>
                      <small className="text-[11px] text-[var(--fos-text-3)]">{member.identity}</small>
                    </div>
                    <div className="text-[11px]">
                      <span className={member.pointMode === 'allocated' ? 'text-[var(--fos-success)]' : 'text-[var(--fos-warning,#d97706)]'}>
                        {member.pointMode === 'allocated' ? '独立限额钱包' : '无限模式'}
                      </span>
                    </div>
                    <div className="tabular-nums text-[var(--fos-text-1)]">{formatPoints(member.balancePoints)} 积分</div>
                    <div className="text-right">
                      <button type="button" className="fos-btn fos-btn-ghost fos-btn-sm" onClick={() => openModal([member])}>分配</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="mt-6 overflow-hidden rounded-[12px] border border-[var(--fos-border-mid)] bg-[var(--fos-bg-2)]">
            <div className="border-b border-[var(--fos-border-soft)] px-5 py-4">
              <h2 className="text-[13px] font-bold text-[var(--fos-text-1)]">最近分发记录</h2>
            </div>
            {history.length === 0 ? (
              <div className="px-5 py-8 text-center text-[12px] text-[var(--fos-text-4)]">暂无分发记录</div>
            ) : (
              <div className="divide-y divide-[var(--fos-border-soft)]">
                {history.map((row) => (
                  <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[12px]">
                    <div className="min-w-0">
                      <strong className="text-[var(--fos-text-1)]">{row.targetUsername}</strong>
                      {row.note ? <span className="ml-2 text-[11px] text-[var(--fos-text-3)]">· {row.note}</span> : null}
                      <div className="text-[11px] text-[var(--fos-text-4)]">{formatDate(row.createdAt)}</div>
                    </div>
                    <div className="text-right tabular-nums">
                      <strong className="text-[var(--fos-danger-text)]">-{formatPoints(row.points)} 积分</strong>
                      <div className="text-[11px] text-[var(--fos-text-4)]">余额 {formatPoints(row.balanceAfterPoints)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </section>
      </div>

      {modalTargets ? (
        <ViewportDialogLayer>
          <div className="fos-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setModalTargets(null) }}>
            <section role="dialog" aria-modal="true" aria-label="从本人钱包分配积分" className="fos-dialog w-full max-w-[540px]">
              <div className="fos-dialog-head">
                <div>
                  <h2 className="text-[16px] font-bold text-[var(--fos-text-1)]">从本人钱包分配积分</h2>
                  <p className="mt-1 text-[11px] text-[var(--fos-text-3)]">严格扣除本人钱包余额，绝不会动用管理账号或平台积分。</p>
                </div>
                <button type="button" className="fos-icon-btn" disabled={saving} onClick={() => setModalTargets(null)} aria-label="关闭">
                  <AppIcon name="close" className="h-4 w-4" />
                </button>
              </div>
              <div className="fos-dialog-body">
                <label className="block">
                  <span className="mb-2 block text-[11px] font-semibold text-[var(--fos-text-2)]">每人分配积分</span>
                  <input
                    data-testid="leader-allocate-points"
                    className="fos-input w-full"
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    autoFocus
                    value={modalPoints}
                    onChange={(event) => setModalPoints(event.target.value)}
                    placeholder="请输入正整数积分"
                  />
                </label>
                <div className="mt-4 max-h-[160px] overflow-y-auto rounded-[10px] border border-[var(--fos-border-soft)] bg-[var(--fos-fill-soft)] px-3 py-2 text-[11px]">
                  {modalTargets.map((target) => (
                    <div key={target.id} className="flex items-center justify-between py-1">
                      <span className="truncate text-[var(--fos-text-1)]">{target.username}</span>
                      <span className="tabular-nums text-[var(--fos-text-3)]">当前 {formatPoints(target.balancePoints)} 积分</span>
                    </div>
                  ))}
                </div>
                <div className="mt-4 rounded-[10px] border border-[var(--fos-border-mid)] bg-[var(--fos-fill-soft)] px-4 py-3 text-[12px]">
                  <p>合计 {targetCount} 人 × {validPoints ? formatPoints(parsedPoints) : '—'} = {formatPoints(totalCost)} 积分</p>
                  <p className="mt-1.5 text-[var(--fos-text-2)]">
                    本人可用余额 {formatPoints(availablePoints)} → 分发后剩余{' '}
                    <strong className={remainingAfter < 0 ? 'text-[var(--fos-danger-text)]' : 'text-[var(--fos-text-1)]'}>
                      {formatPoints(remainingAfter)}
                    </strong>
                  </p>
                  {modalTargets.some((target) => target.pointMode !== 'allocated') ? (
                    <p className="mt-1.5 text-[11px] text-[var(--fos-warning,#d97706)]">
                      提示：所选成员中包含「无限模式」账号，如要严格限额请联系管理员将其改为「分配积分」。
                    </p>
                  ) : null}
                </div>
                <label className="mt-4 block">
                  <span className="mb-2 block text-[11px] font-semibold text-[var(--fos-text-2)]">备注（可选）</span>
                  <input className="fos-input w-full" maxLength={200} value={modalNote} onChange={(event) => setModalNote(event.target.value)} />
                </label>
                {modalError ? <p role="alert" className="mt-3 rounded-[8px] border border-[var(--fos-danger)]/25 bg-[var(--fos-danger-soft)] px-3 py-2 text-[11px] text-[var(--fos-danger-text)]">{modalError}</p> : null}
              </div>
              <div className="fos-dialog-foot">
                <button type="button" className="fos-btn fos-btn-lg fos-btn-ghost" disabled={saving} onClick={() => setModalTargets(null)}>取消</button>
                <button type="button" data-testid="leader-allocate-submit" className="fos-btn fos-btn-lg fos-btn-primary" disabled={!canSubmit} onClick={() => void submitAllocate()}>
                  {saving ? '处理中…' : '确认分发'}
                </button>
              </div>
            </section>
          </div>
        </ViewportDialogLayer>
      ) : null}
    </FosShell>
  )
}
