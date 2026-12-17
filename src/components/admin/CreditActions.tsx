'use client'
import { useRef, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import { notify } from '@/lib/ui/feedback'

export type CreditLot = {
  id: string
  origin: string
  redemption: string
  available: number
  createdAt: string
  status: string
  initialPoints: string
  remainingPoints: string
  frozenPoints: string
  expiresAt: string | null
}
export type Adjustment = {
  id: string
  operatorUserId: string
  targetId: string
  reason: string
  action: string
  createdAt: string
  beforeJson: { balance: number; remaining: number }
  afterJson: {
    name: string
    operator: string
    points: number
    source: string
    redemption: string
    bucketId: string
    balance: number
    remaining: number
    transactionId: string
  }
}
export function localTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}
export function CreditActions({
  user,
  lots,
  history,
  busy,
  setBusy,
  refresh,
}: {
  user: { id: string; name: string; balancePoints: number }
  lots: CreditLot[]
  history: Adjustment[]
  busy: boolean
  setBusy: (v: boolean) => void
  refresh: () => Promise<void>
}) {
  const [mode, setMode] = useState<'grant' | 'reclaim'>('grant')
  const [lotId, setLot] = useState('')
  const [input, setInput] = useState('')
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const request = useRef({ signature: '', key: '', pending: false })
  const eligible = lots.filter((b) => b.available > 0)
  const lot = eligible.find((b) => b.id === lotId)
  const reclaim = mode === 'reclaim'
  const verb = reclaim ? '收回' : '发放'
  const points = Number(input)
  const max = reclaim ? Math.min(lot?.available || 0, user.balancePoints, 10000000) : 10000000
  const valid =
    (reclaim ? /^\d+(\.\d{1,4})?$/ : /^\d+$/).test(input) && points > 0 && points <= max && !!reason.trim()
  async function submit() {
    if (!valid || busy || request.current.pending || !confirm) return
    const change = {
      ...(reclaim ? { reclaimPoints: points, bucketId: lotId } : { grantPoints: points }),
      note: reason.trim(),
    }
    const signature = JSON.stringify([user.id, change])
    if (request.current.signature !== signature)
      request.current = { signature, key: crypto.randomUUID(), pending: false }
    request.current.pending = true
    setBusy(true)
    setError('')
    try {
      const response = await apiFetch(`/api/admin/accounts/personal/${encodeURIComponent(user.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...change, idempotencyKey: request.current.key }),
      })
      if (!response.ok) throw new Error(await readApiErrorMessage(response, '操作失败，请核对流水后重试'))
      notify(`已${verb} ${points} 积分，流水已保存`, 'success')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '请核对流水后重试')
    } finally {
      request.current.pending = false
      setBusy(false)
    }
  }
  return (
    <div className="credit-actions">
      <div className="audit-tabs">
        {(['grant', 'reclaim'] as const).map((key) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            aria-pressed={mode === key}
            onClick={() => {
              setMode(key)
              setConfirm(false)
              setError('')
              setInput('')
              setLot('')
              setReason('')
            }}
          >
            {key === 'grant' ? '发放积分' : '收回积分'}
          </button>
        ))}
      </div>
      <p>
        {reclaim
          ? '只能收回已核实的赠送余额。自付、会员、冻结、已消费和过期积分受保护。'
          : '发放永久有效的赠送积分，单独记账，不计入用户实付。'}
      </p>
      {reclaim && !eligible.length ? (
        <strong>当前没有可收回的积分</strong>
      ) : (
        <>
          <fieldset disabled={busy || confirm}>
            {reclaim && (
              <label>
                选择原入账记录
                <select
                  className="fos-input"
                  value={lotId}
                  onChange={(e) => {
                    setLot(e.target.value)
                    setInput('')
                  }}
                >
                  <option value="">请选择来源</option>
                  {eligible.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.origin} {b.redemption} · {localTime(b.createdAt)} · 余 {b.available} 分 · {b.id.slice(-6)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {verb}数量（积分）
              <input
                className="fos-input"
                inputMode="decimal"
                placeholder={reclaim ? '最多四位小数' : '请输入正整数'}
                value={input}
                onChange={(e) => setInput(e.target.value.trim())}
              />
            </label>
            {reclaim && lot && (
              <button className="fos-btn fos-btn-ghost" type="button" onClick={() => setInput(String(max))}>
                填入本笔可收回的 {max} 分
              </button>
            )}
            <label>
              操作原因（必填）
              <textarea
                rows={2}
                className="fos-input"
                placeholder="填写原因或财务凭证号，最多 200 字"
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </fieldset>
          {input &&
            (!Number.isFinite(points) ||
              points <= 0 ||
              points > max ||
              (!reclaim && !Number.isInteger(points)) ||
              (reclaim && Number(points.toFixed(4)) !== points)) && (
              <p role="alert">请检查积分数量，当前上限 {max} 分。</p>
            )}
          {confirm && (
            <p role="status">
              {user.name} · {verb} {points} 分 · 预计可用{' '}
              {Number((user.balancePoints + (reclaim ? -points : points)).toFixed(4))} 分。
              {reclaim ? '收回后注销积分，不恢复兑换次数。' : ''}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="audit-tabs">
            {confirm && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirm(false)
                  setError('')
                }}
              >
                返回修改
              </button>
            )}
            <button
              type="button"
              className="fos-btn fos-btn-primary"
              disabled={!valid || busy}
              onClick={() => (confirm ? void submit() : setConfirm(true))}
            >
              {busy ? '正在保存…' : confirm ? `确认${verb}` : `核对${verb}信息`}
            </button>
          </div>
        </>
      )}
      <details>
        <summary>近期调账记录（最多 30 笔）</summary>
        {!history.length && <p>暂无新调账记录。</p>}
        {history.map((row) => (
          <article key={row.id}>
            <b>
              {row.action === 'personal_grant' ? '发放' : '收回'} {row.afterJson.points} 分 · {row.afterJson.source}{' '}
              {row.afterJson.redemption}
            </b>
            <p>
              {localTime(row.createdAt)} · {row.afterJson.operator} · 可用 {row.beforeJson.balance} →{' '}
              {row.afterJson.balance}
            </p>
            <p>{row.reason}</p>
            <p>流水号 {row.afterJson.transactionId}</p>
          </article>
        ))}
      </details>
    </div>
  )
}
