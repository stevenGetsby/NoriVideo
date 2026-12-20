'use client'

import { useEffect, useRef, useState } from 'react'
import {
  formatTrialDurationLabel,
  formatTrialDurationShort,
  toDatetimeLocalInput,
} from './StudentAccessExpiryModal'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import { copyTextToClipboard } from '@/lib/ui/clipboard'
import { notify } from '@/lib/ui/feedback'

export interface FixedInviteCodeData {
  id: string
  code: string
  issuerType?: string
  issuerUserId?: string | null
  fixedOwnerUserId?: string | null
  label: string | null
  maxUses: number
  usedCount: number
  bonusPoints: number
  status: string
  expiresAt: string | null
  trialDurationHours?: number | null
  isExpired: boolean
  createdAt: string
  updatedAt?: string
}

export type BatchTotals = { count: number; consumed: number; period: number }
export type InviteBatch = BatchTotals &
  Pick<FixedInviteCodeData, 'expiresAt' | 'trialDurationHours' | 'createdAt' | 'label'> & { id: number }
interface Props {
  fixedCode: FixedInviteCodeData | null | undefined
  canIssue: boolean
  locale: string
  loading?: boolean
  issuerQuota?: number | null
  issuerRemainingQuota?: number | null
  onUpdated: (next: FixedInviteCodeData) => void | Promise<void>
  batches?: InviteBatch[]
  legacyBatch?: BatchTotals | null
  selected?: string
  onSelect?: (id: string) => void
  period?: string
}

const date = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short', hour12: false })
    : '永久有效'
const inputStyle =
  'min-w-0 w-full bg-[var(--fos-bg-1)] border border-[var(--fos-border-mid)] rounded-lg px-3 py-2 text-[13px] text-[var(--fos-text-1)]'
const ghost = 'fos-btn fos-btn-sm fos-btn-ghost'
const validDays = (value: string) => /^\d+$/.test(value) && +value >= 1 && +value <= 3650

export function FixedInviteCodeCard({
  fixedCode: code,
  canIssue,
  locale,
  loading,
  issuerRemainingQuota,
  onUpdated,
  batches = [],
  legacyBatch,
  selected = '',
  onSelect,
  period,
}: Props) {
  const [expiry, setExpiry] = useState('')
  const [trial, setTrial] = useState('')
  const [until, setUntil] = useState('')
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const history = useRef<HTMLDivElement>(null)
  const lock = useRef(false)
  useEffect(() => {
    setExpiry('')
    setTrial('')
    setUntil(toDatetimeLocalInput(code?.expiresAt))
    setLabel(code?.label || '')
    setError('')
  }, [code?.id, code?.expiresAt, code?.trialDurationHours, code?.label])

  async function save(payload: Record<string, unknown>) {
    if (lock.current) return
    lock.current = true
    setSaving(true)
    setError('')
    try {
      const res = await apiFetch('/api/invites/codes', {
        method: code ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(await readApiErrorMessage(res, '保存失败，请重试'))
      const { fixedCode } = await res.json()
      if (!fixedCode) throw new Error('未收到邀请码，请刷新后重试')
      if (!payload.status) {
        setExpiry('')
        setTrial('')
        setLabel(fixedCode.label || '')
      }
      await onUpdated(fixedCode)
      if (!payload.status && history.current) history.current.scrollTop = 0
      notify(payload.status ? '邀请码状态已更新' : code ? '已保存为新批次' : '邀请码已生成', 'success')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      lock.current = false
      setSaving(false)
    }
  }
  if (!code)
    return (
      <section className="p-5">
        {loading ? (
          '正在加载邀请码…'
        ) : canIssue ? (
          <button type="button" disabled={saving} className={ghost} onClick={() => void save({ count: 1 })}>
            生成固定邀请码
          </button>
        ) : (
          '暂无邀请码'
        )}
        {error && (
          <div role="alert" className="mt-2 text-[var(--fos-danger-text)]">
            {error}
          </div>
        )}
      </section>
    )
  const link = `${typeof window === 'undefined' ? 'https://lanmiaoai.com' : window.location.origin}/${locale}/auth/signup?code=${encodeURIComponent(code.code)}`
  const copy = async (text: string) => {
    const ok = await copyTextToClipboard(text)
    notify(ok ? '已复制' : '复制失败，请手动复制', ok ? 'success' : 'error')
  }
  const disabled = code.status !== 'active'
  const expired = code.isExpired || (code.expiresAt && Date.parse(code.expiresAt) <= Date.now())
  const remaining = issuerRemainingQuota ?? (code.maxUses ? Math.max(0, code.maxUses - code.usedCount) : null)
  const status = !canIssue || disabled ? '已停用' : expired ? '已过期' : remaining === 0 ? '名额已满' : '可使用'
  const submit = () => {
    const patch: Record<string, unknown> = {}
    if (expiry === 'date') {
      if (!(Date.parse(until) > Date.now())) return setError('请选择未来的截止时间')
      patch.expiresAt = new Date(until).toISOString()
    } else if (expiry === 'permanent') patch.expiresAt = null
    else if (expiry) {
      if (!validDays(expiry)) return setError('邀请码有效期请输入 1 至 3650 的整数天数')
      patch.expiresInDays = +expiry
    } else if (expired) return setError('邀请码已过期，请重新设置有效期')
    if (trial === 'permanent') patch.trialDurationHours = null
    else if (trial) {
      if (!validDays(trial)) return setError('试用期限请输入 1 至 3650 的整数天数')
      if (trial === '1') patch.trialDurationHours = 24
      else patch.trialDurationDays = +trial
    }
    const nextLabel = label.trim()
    if (nextLabel !== (code.label || '').trim()) patch.label = nextLabel || null
    if (!Object.keys(patch).length) return setError('请先修改有效期、试用期限或批次备注后再保存')
    void save(patch)
  }
  return (
    <section
      data-testid="fixed-invite-code-card"
      className="overflow-hidden rounded-2xl border border-[var(--fos-border-mid)] bg-[var(--fos-bg-2)] text-[12px] text-[var(--fos-text-2)]"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-[var(--fos-border-soft)] p-5">
        <div className="min-w-0 flex-auto">
          <div className="flex flex-wrap items-center gap-3">
            <code
              data-testid="fixed-invite-code-value"
              className="break-all text-xl font-bold tracking-wider text-[var(--fos-text-1)]"
            >
              {code.code}
            </code>
            <span className="text-[var(--fos-primary-text)]">{status}</span>已邀请 {code.usedCount} 人 · 剩余{' '}
            {remaining ?? '不限'} · 每人赠 {code.bonusPoints} 积分
          </div>
          <div
            data-testid="fixed-invite-link-preview"
            className="mt-1 select-all truncate text-[var(--fos-text-3)]"
          >
            {link}
          </div>
        </div>
        <button className={ghost} onClick={() => void copy(code.code)}>
          复制码
        </button>
        <button
          className="fos-btn fos-btn-primary fos-btn-sm"
          data-testid="fixed-copy-link-btn"
          onClick={() => void copy(link)}
        >
          复制链接
        </button>
        {canIssue && (
          <button
            disabled={saving}
            className={ghost}
            onClick={() => void save({ status: disabled ? 'active' : 'disabled' })}
          >
            {disabled ? '恢复使用' : '停用此码'}
          </button>
        )}
      </header>
      <div className="grid md:grid-cols-[minmax(260px,0.85fr)_minmax(0,1.4fr)]">
        <aside className="min-w-0 border-r border-[var(--fos-border-soft)] bg-[var(--fos-fill-soft)] p-4">
          <div className="mb-2 flex items-center justify-between">
            <strong>邀请批次</strong>
            <button className={ghost} aria-pressed={!selected} onClick={() => onSelect?.('')}>
              全部直邀
            </button>
          </div>
          <div ref={history} className="max-h-[330px] space-y-1 overflow-y-auto">
            {!batches.length && !legacyBatch && <p>保存后可在这里按批次查看受邀人。</p>}
            {[
              ...batches,
              ...(legacyBatch
                ? [
                    {
                      ...legacyBatch,
                      id: 0,
                      label: '历史邀请',
                      createdAt: '',
                      expiresAt: null,
                      trialDurationHours: null,
                    },
                  ]
                : []),
            ].map((b) => (
              <button
                key={b.id}
                aria-pressed={selected === String(b.id)}
                onClick={() => onSelect?.(String(b.id))}
                className="block w-full rounded-xl border border-transparent p-3 text-left leading-5 hover:bg-[var(--fos-bg-3)] aria-pressed:border-[var(--fos-primary)] aria-pressed:bg-[var(--fos-primary-soft)]"
              >
                <strong className="block break-all text-[13px] text-[var(--fos-text-1)]">
                  {b.label || '未命名'} {b.id ? `· #${b.id}` : ''}
                </strong>
                {b.id ? (
                  <>
                    <div>{date(b.createdAt)} 保存</div>
                    <div>
                      码 {b.expiresAt ? `截至 ${date(b.expiresAt)}` : '永久有效'} · 试用{' '}
                      {formatTrialDurationShort(b.trialDurationHours)}
                    </div>
                  </>
                ) : (
                  <div>未记录当时的配置</div>
                )}
                <div className="tabular-nums text-[var(--fos-primary-text)]">
                  直邀 {b.count} 人 · 累计 {b.consumed.toLocaleString('zh-CN')} 积分 · {period}{' '}
                  {b.period.toLocaleString('zh-CN')}
                </div>
              </button>
            ))}
          </div>
        </aside>
        <fieldset disabled={saving || !canIssue} className="min-w-0 space-y-4 p-5">
          <div>
            <strong className="text-[14px] text-[var(--fos-text-1)]">新建邀请批次</strong>
            <p className="mt-1">固定码和链接不变。保存后，所有链接按新设置注册，已注册用户不受影响。</p>
          </div>
          {([false, true] as const).map((isTrial) => {
            const value = isTrial ? trial : expiry
            const change = isTrial ? setTrial : setExpiry
            const prefix = isTrial ? 'fixed-trial' : 'fixed'
            const title = isTrial ? '单人试用期限' : '邀请码有效期'
            return (
              <div key={prefix} className="space-y-2">
                <div className="flex flex-wrap justify-between gap-1">
                  <strong>{title}</strong>
                  {isTrial ? (
                    <span data-testid="fixed-trial-duration-badge">
                      {formatTrialDurationLabel(code.trialDurationHours)}
                    </span>
                  ) : (
                    <span>当前 {date(code.expiresAt)}</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {['1', ...(isTrial ? ['3'] : []), '7', '30', 'permanent', ...(!isTrial ? ['date'] : [])].map(
                    (v) => (
                      <button
                        type="button"
                        key={v}
                        data-testid={`${prefix}-preset-${v === '1' ? '24h' : +v ? v + 'd' : v}`}
                        aria-pressed={value === v}
                        className={`${ghost} aria-pressed:bg-[var(--fos-primary-soft)] aria-pressed:text-[var(--fos-primary-text)]`}
                        onClick={() => change(value === v ? '' : v)}
                      >
                        {v === 'date' ? '指定时间' : v === 'permanent' ? '永久' : `${v} 天`}
                      </button>
                    ),
                  )}
                  <label className="flex w-28 items-center gap-1">
                    <input
                      aria-label={`${title}天数`}
                      data-testid={`${prefix}-custom-days-input`}
                      className={inputStyle}
                      inputMode="numeric"
                      placeholder="自定义"
                      value={['date', 'permanent'].includes(value) ? '' : value}
                      onChange={(e) =>
                        change(
                          e.target.value === 'date' || e.target.value === 'permanent' ? '无效' : e.target.value,
                        )
                      }
                    />
                    天
                  </label>
                </div>
                {value === 'date' && (
                  <input
                    type="datetime-local"
                    className={inputStyle}
                    aria-label="截止时间"
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                )}
              </div>
            )
          })}
          <label className="block">
            <strong className="mb-2 block">批次备注</strong>
            <input
              className={inputStyle}
              aria-label="批次备注"
              placeholder="例如 12 月体验班"
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          {error && (
            <div role="alert" className="text-[var(--fos-danger-text)]">
              {error}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>有效天数从保存起算，个人试用从首次成功激活时起算。</span>
            <button type="button" className="fos-btn fos-btn-primary" data-testid="save-batch" onClick={submit}>
              {saving ? '保存中…' : '保存为新批次'}
            </button>
          </div>
        </fieldset>
      </div>
    </section>
  )
}
