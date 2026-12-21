'use client'

import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import { renderQrToCanvas } from '@/lib/qr/encode-qr'
import { copyTextToClipboard } from '@/lib/ui/clipboard'
import { confirmAction, notify } from '@/lib/ui/feedback'
import type { invitePolicy } from '@/lib/team/invite-policy'

export type TeamInviteRow = {
  id: string
  code: string
  displayCode: string
  label: string
  maxUses: number
  usedCount: number
  expiresAt: string | null
  expired: boolean
  defaultPointMode: string
  status: string
  dailyPointLimit: number | null
  policy?: ReturnType<typeof invitePolicy>
}
type History = {
  missing: number
  joins: { name: string; joinedAt: string; identity: string; expiresAt: string | null; status: string }[]
}

const date = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
const statusNames: Record<string, string> = { active: '正常', disabled: '已停用', deleted: '已移除' }

function exportHistory(history: History, label: string) {
  const rows = [
    ['成员', '加入时间', '加入身份', '转只读时间', '当前账号状态'],
    ...history.joins.map((j) => [
      j.name,
      date(j.joinedAt),
      j.identity,
      j.expiresAt ? date(j.expiresAt) : '长期',
      statusNames[j.status] || j.status,
    ]),
  ]
  const csv = rows
    .map((row) =>
      row
        .map(
          (cell) =>
            `"${String(cell)
              .replace(/^\s*[=+@-]/, "'$&")
              .replaceAll('"', '""')}"`,
        )
        .join(','),
    )
    .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  a.download = `${label}-加入记录.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function InviteRow({
  row,
  locale,
  reload,
  setConfirming,
  workName,
}: {
  row: TeamInviteRow
  locale: string
  reload: () => void
  setConfirming: (value: boolean) => void
  workName?: string
}) {
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<History | null>(null)
  const [qr, setQr] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const url = `/api/team/invite-codes/${encodeURIComponent(row.id)}`
  const link =
    typeof window === 'undefined'
      ? ''
      : `${window.location.origin}/${locale}/join/team?code=${encodeURIComponent(row.code)}`
  const deadline = row.expiresAt ? Date.parse(row.expiresAt) : Infinity
  const [expiredAt, setExpiredAt] = useState<number | null>(null)
  const expired = row.expired || deadline === expiredAt || deadline <= Date.now()
  useEffect(() => {
    if (row.expired || !Number.isFinite(deadline)) return
    let timer: ReturnType<typeof setTimeout>
    function check() {
      clearTimeout(timer)
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        setExpiredAt(deadline)
        setQr(false)
      } else {
        timer = setTimeout(check, Math.min(remaining, 2_147_483_647))
      }
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', check) }
  }, [deadline, row.expired])
  const active = row.status === 'active' && !expired && row.usedCount < row.maxUses
  const paused = row.status === 'paused' && !expired
  const policy = row.policy
  const c = policy?.memberControls
  useEffect(() => {
    if (qr && canvas.current) {
      try {
        renderQrToCanvas(canvas.current, link, 480)
      } catch {
        setQr(false)
        notify('二维码生成失败，请复制链接')
      }
    }
  }, [qr, link])
  async function run(action: 'pause' | 'resume' | 'revoke' | 'history') {
    if (busy) return
    if (action === 'history' && history) {
      setHistory(null)
      return
    }
    if (action === 'revoke') {
      setConfirming(true)
      try {
        if (!await confirmAction({
          title: '撤销团队邀请码？',
          message: `「${row.label}」撤销后不能恢复。已加入的成员不受影响。`,
          confirmLabel: '撤销',
        })) return
      } finally { setConfirming(false) }
    }
    setBusy(true)
    try {
      const response = await apiFetch(
        url,
        action === 'history'
          ? { cache: 'no-store' }
          : { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) },
      )
      if (!response.ok) throw new Error(await readApiErrorMessage(response, '操作失败，请刷新后重试'))
      if (action === 'history') setHistory(await response.json())
      else {
        setQr(false)
        reload()
        notify('邀请码状态已更新', 'success')
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  async function copy(value: string) {
    if (await copyTextToClipboard(value)) notify('复制成功', 'success')
    else notify('复制失败，请手动复制')
  }
  return (
    <article className="min-w-0 space-y-2 rounded-xl border border-[var(--fos-border-mid)] px-4 py-3 text-xs leading-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{row.label}</strong>
        <code>{row.displayCode}</code>
        <span className={active ? 'text-[var(--fos-success)]' : 'text-[var(--fos-text-3)]'}>
          {active
            ? '生效中'
            : row.status === 'revoked'
              ? '已撤销'
              : row.status === 'exhausted'
                ? '已用完'
                : expired
                  ? '已过期'
                  : '已暂停'}
        </span>
      </div>
      <p>
        已用 {row.usedCount} / {row.maxUses} 人 ·{' '}
        {c?.viewer ? '只读成员' : policy?.projectLeader ? '项目组长' : '创作成员'} ·{' '}
        {row.defaultPointMode === 'allocated' ? '分配积分' : '共享积分'} ·{' '}
        {row.dailyPointLimit == null ? '每日不限额' : `每日 ${row.dailyPointLimit} 积分`}
      </p>
      <p className="text-[var(--fos-text-3)]">
        {row.expiresAt ? `码有效至 ${date(row.expiresAt)}` : '长期有效'}
        {policy?.memberDays ? ` · 加入 ${policy.memberDays} 天后只读` : ''}
        {policy?.workId ? ` · ${workName || '项目不可用'}` : ''}
      </p>
      <div className="flex flex-wrap gap-1">
        {active && (
          <>
            <button className="fos-btn fos-btn-sm fos-btn-ghost" onClick={() => void copy(row.code)}>
              复制码
            </button>
            <button className="fos-btn fos-btn-sm fos-btn-ghost" onClick={() => void copy(link)}>
              复制链接
            </button>
            <button className="fos-btn fos-btn-sm fos-btn-ghost" aria-expanded={qr} onClick={() => setQr(!qr)}>
              二维码
            </button>
          </>
        )}
        <button
          className="fos-btn fos-btn-sm fos-btn-ghost"
          disabled={busy}
          aria-expanded={!!history}
          onClick={() => void run('history')}
        >
          加入记录
        </button>
        {(active || paused) && (
          <>
            <button
              className="fos-btn fos-btn-sm fos-btn-ghost"
              disabled={busy}
              onClick={() => void run(active ? 'pause' : 'resume')}
            >
              {active ? '暂停' : '恢复'}
            </button>
            <button className="fos-btn fos-btn-sm fos-btn-danger" disabled={busy} onClick={() => void run('revoke')}>
              撤销
            </button>
          </>
        )}
      </div>
      {qr && active && (
        <div>
          <canvas className="w-44 max-w-full" ref={canvas} aria-label="团队邀请二维码" />
          <button
            className="fos-btn fos-btn-sm"
            onClick={() => {
              if (canvas.current) {
                const a = document.createElement('a')
                a.href = canvas.current.toDataURL()
                a.download = '团队邀请.png'
                a.click()
              }
            }}
          >
            下载二维码
          </button>
        </div>
      )}
      {history && (
        <div className="max-h-56 overflow-auto border-t border-[var(--fos-border-mid)] pt-2">
          {!!history.missing && <p>另有 {history.missing} 次使用没有逐人记录。</p>}
          {!history.joins.length ? (
            <p>暂无可查询的加入记录</p>
          ) : (
            <button className="fos-btn fos-btn-sm" onClick={() => exportHistory(history, row.label)}>
              导出加入记录
            </button>
          )}
          {history.joins.map((j, i) => (
            <p key={i}>
              {j.name} · {j.identity} · {date(j.joinedAt)} 加入 · {statusNames[j.status] || j.status}
              {j.expiresAt ? ` · ${date(j.expiresAt)} 转只读` : ''}
            </p>
          ))}
        </div>
      )}
    </article>
  )
}
