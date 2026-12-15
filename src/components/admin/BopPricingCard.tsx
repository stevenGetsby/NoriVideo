'use client'

import { useEffect, useState } from 'react'
import type { Report } from '@/lib/providers/bopbop/quotes'
import type { RuntimeModelCapabilityAndPriceSummary } from '@/lib/platform-services/route-pricing-summary'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'

const url = '/api/admin/services/bopbop/sync-pricing'
const time = (s?: string) =>
  s ? new Date(s).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '尚未同步'
type Result = {
  id: string
  upstream: string
  status: string
  code?: string
  message?: string
  requestId?: string
  queryId?: string
  live: boolean
}
export function BopPricingCard({
  update,
}: {
  update: (rows: Record<string, RuntimeModelCapabilityAndPriceSummary>) => void
}) {
  const [report, set] = useState<Report | null>(null)
  const [busy, lock] = useState('')
  const [notice, say] = useState('')
  const [id, edit] = useState('')
  const [task, show] = useState<Result>()
  useEffect(() => {
    const controller = new AbortController()
    apiFetch(url, { cache: 'no-store', signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const data = await r.json()
        if (!controller.signal.aborted) set((old) => old || data.report)
      })
      .catch(() => {
        if (!controller.signal.aborted) say('读取报价状态失败')
      })
    return () => controller.abort()
  }, [])
  async function run(action: string) {
    lock(action)
    say('')
    show(undefined)
    try {
      const r = await apiFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id }),
        signal: AbortSignal.timeout(24000),
      })
      if (!r.ok) throw Error(await readApiErrorMessage(r, '操作失败，请重试'))
      const data = await r.json()
      if (action === 'inspect') show(data)
      else {
        set(data.report)
        update(data.runtimeModelSummaries)
        say(data.report.error ? '' : '已同步可用报价，员工售价未变更。')
      }
    } catch (e) {
      say(e instanceof Error ? e.message : '操作失败')
    } finally {
      lock('')
    }
  }
  return (
    <section className="nori-admin-panel mt-5" data-testid="bop-pricing">
      <div className="nori-admin-panel-head">
        <h3>BOPBOP 采购成本</h3>
        <button
          type="button"
          className="fos-btn fos-btn-primary fos-btn-sm"
          disabled={!!busy}
          onClick={() => void run('sync')}
        >
          {busy === 'sync' ? '同步中…' : '同步 BOPBOP 成本价'}
        </button>
      </div>
      <div className="nori-admin-panel-body space-y-3 text-sm">
        <p>
          每 6 小时更新 · 最近成功（北京时间）{time(report?.synced)} · 仅更新采购成本，员工售价沿用原定价规则。
        </p>
        {report?.error && (
          <p role="alert">
            {time(report.attempted)} 同步失败，{report.error}。沿用上次有效成本，未同步过的规格使用本地表。
          </p>
        )}
        {!!report?.warnings.length && (
          <div role="alert">
            以下报价保留原成本，需核对
            {report.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </div>
        )}
        {report && (
          <details>
            <summary>查看成本表、变动与待确认模型（{report.pending.length}）</summary>
            {Object.entries(report.prices).map(([model, prices]) => (
              <p key={model}>
                {model} ·{' '}
                {Object.entries(prices)
                  .map(
                    ([key, price]) =>
                      `${key} ¥${price}/${key === 'image' ? '张' : model === 'happywan-fixed-nv' ? '条' : '秒'}`,
                  )
                  .join('　')}
              </p>
            ))}
            <p className="mt-3">待确认，未自动上架 · {report.pending.join('、') || '无'}</p>
            <p className="mt-3">最近变动（北京时间）</p>
            {report.changes.map((v, i) => (
              <p key={i}>
                {time(v.slice(0, 24))}
                {v.slice(24)}
              </p>
            ))}
          </details>
        )}
        <div className="flex flex-wrap gap-2">
          <input
            className="min-w-0 flex-1 rounded border bg-transparent px-3"
            aria-label="BOPBOP 任务 ID"
            placeholder="输入平台或上游视频任务 ID"
            value={id}
            disabled={!!busy}
            onChange={(e) => {
              edit(e.target.value)
              show(undefined)
            }}
          />
          <button
            type="button"
            className="fos-btn fos-btn-ghost fos-btn-sm"
            disabled={!id.trim() || !!busy}
            onClick={() => void run('inspect')}
          >
            {busy === 'inspect' ? '查询中…' : '查询上游报错'}
          </button>
        </div>
        {notice && <p role="status">{notice}</p>}
        {task && (
          <div className="break-words">
            <p>
              {task.live ? '上游实时返回' : '实时查询失败，以下为本地记录'} · {task.status} · {task.code}{' '}
              {task.message}
            </p>
            <p>
              平台 {task.id} · 上游 {task.upstream}
            </p>
            <p>
              原请求 ID {task.requestId || '未返回'} · 本次查询 ID {task.queryId || '未返回'}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
