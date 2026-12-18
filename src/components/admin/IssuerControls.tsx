'use client'
import { useState, useRef, useEffect } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import type { findIssuerCandidates } from '@/lib/invites/issuer-limits'
export type Candidate = Awaited<ReturnType<typeof findIssuerCandidates>>[number]
const endpoint = '/api/admin/invite-issuers'
async function post(payload: unknown) {
  const response = await apiFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.message || result.error?.message || '操作失败，请重试')
  return result
}
export function IssuerLookup({
  selected,
  choose,
  disabled,
}: {
  selected?: Candidate
  choose: (row?: Candidate) => void
  disabled: boolean
}) {
  const [q, type] = useState(''),
    [items, set] = useState<Candidate[]>([]),
    [status, show] = useState('')
  useEffect(() => {
    let live = true
    if (selected || !q.trim()) return
    const timer = setTimeout(async () => {
      try {
        const { items } = await post({ action: 'candidates', q: q.trim() })
        if (live) {
          set(items)
          show(items.length ? '' : '没有匹配账号，请核对用户名或完整手机号。')
        }
      } catch (e) {
        if (live) show(String(e))
      }
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q, selected])
  return (
    <div className="space-y-1 text-[12px] md:col-span-3">
      <label htmlFor="issuer-lookup">手机号或用户名</label>
      <input
        id="issuer-lookup"
        data-testid="admin-whitelist-identifier-input"
        className="fos-input w-full"
        placeholder="输入关键字或完整手机号"
        autoComplete="off"
        value={selected?.name ?? q}
        disabled={disabled}
        onChange={(e) => {
          type(e.target.value)
          choose()
          set([])
          show('正在匹配…')
        }}
        onKeyDown={(e) => {
          if (!selected && e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (items.length === 1) {
              choose(items[0])
              type('')
            }
          }
        }}
      />
      {selected ? (
        <div>
          {selected.phone} · {selected.enabled ? '已开白' : selected.existing ? '已关闭' : '待开白'}{' '}
          <button className="fos-btn fos-btn-sm" type="button" disabled={disabled} onClick={() => choose()}>
            重选
          </button>
        </div>
      ) : (
        q.trim() && (
          <div className="issuer-matches" role="group" aria-label="匹配账号">
            <span role="status">{status}</span>
            {items.map((r) => (
              <button
                key={r.userId}
                type="button"
                onClick={() => {
                  choose(r)
                  type('')
                }}
              >
                {r.name} · {r.phone || '未绑定手机'} · {r.userId.slice(-6)} {r.enabled ? '已开白' : ''}
              </button>
            ))}
          </div>
        )
      )}
    </div>
  )
}
type Row = {
  userId: string
  name: string
  quota: number | null
  quotaUsed?: number
  fixedCode?: { id: string; maxUses: number; usedCount: number } | null
}
export function IssuerLimits({
  row,
  close,
  saved,
}: {
  row: Row
  close: () => void
  saved: (message: string) => void
}) {
  const ref = useRef<HTMLDialogElement>(null),
    lock = useRef(false)
  const [total, quota] = useState(String(row.quota ?? 0)),
    [max, limit] = useState(String(row.fixedCode?.maxUses ?? 0)),
    [error, report] = useState(''),
    [busy, wait] = useState(false)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  async function save() {
    if (lock.current) return
    lock.current = true
    wait(true)
    report('')
    try {
      await post({
        action: 'limits',
        userId: row.userId,
        previousQuota: row.quota,
        codeId: row.fixedCode?.id ?? null,
        previousMax: row.fixedCode?.maxUses ?? null,
        quota: Number(total),
        maxUses: row.fixedCode ? Number(max) : null,
      })
      saved(
        `已更新「${row.name}」账号总配额 ${Number(total) || '不限'}${row.fixedCode ? `，固定码上限 ${Number(max) || '不限'}` : ''}。`,
      )
    } catch (e) {
      report(String(e))
    } finally {
      wait(false)
      lock.current = false
    }
  }
  return (
    <dialog
      className="lm-alert issuer-limits"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      aria-label="调整配额"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h3>调整配额 · {row.name}</h3>
        <p>两项限制同时生效，填 0 表示该项不限。历史使用次数保留。</p>
        <label>
          账号总配额（含历史邀请码，已用 {row.quotaUsed ?? row.fixedCode?.usedCount ?? 0} 次）
          <input
            className="fos-input"
            type="number"
            required
            min={0}
            max={100000}
            disabled={busy}
            value={total}
            onChange={(e) => quota(e.target.value)}
          />
        </label>
        {row.fixedCode && (
          <label>
            固定码使用上限（已用 {row.fixedCode.usedCount} 次）
            <input
              className="fos-input"
              type="number"
              required
              min={0}
              max={100000}
              disabled={busy}
              value={max}
              onChange={(e) => limit(e.target.value)}
            />
          </label>
        )}
        <button
          className="fos-btn"
          type="button"
          disabled={busy}
          onClick={() => {
            quota('0')
            limit('0')
          }}
        >
          全部设为不限
        </button>
        <p role="status">
          {error ||
            `保存后账号总配额 ${Number(total) || '不限'}${row.fixedCode ? `，固定码上限 ${Number(max) || '不限'}` : ''}。不会改变启停状态、赠分或试用期。`}
        </p>
        <div className="lm-line">
          <button type="button" className="fos-btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="fos-btn fos-btn-primary" disabled={busy}>
            保存配额
          </button>
        </div>
      </form>
    </dialog>
  )
}
