'use client'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocale } from 'next-intl'
import { TEAM_BATCH_LIMIT } from '@/lib/account/team-limits'
import { defaultControls } from '@/lib/account/member-controls'
import { MAX_DAILY_POINT_LIMIT } from '@/lib/billing/daily-limit-policy'
import { ViewportDialogLayer } from '@/components/frameos/ViewportDialogLayer'
import { useDialogDismiss } from '@/components/frameos/use-dialog-dismiss'
import '@/components/frameos/team-accounts.css'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import { confirmAction, notify } from '@/lib/ui/feedback'
import { InviteRow, type TeamInviteRow } from './InviteRow'

type Result = {
  teamName: string
  usedSeats: number
  seatLimit: number
  remainingSeats: number
  teamSeatsFrozen: boolean
  codes: TeamInviteRow[]
  works: { id: string; name: string }[]
  hasMore: boolean
}
const states = [
  ['', '全部'],
  ['active', '生效中'],
  ['paused', '已暂停'],
  ['expired', '已过期'],
  ['exhausted', '已用完'],
  ['revoked', '已撤销'],
]
const field = 'fos-input mt-1 w-full min-w-0 py-1.5 text-xs'
function pill(on: boolean) {
  return `fos-btn fos-btn-sm ${on ? 'fos-btn-primary' : 'fos-btn-ghost'}`
}
export function TeamInviteCodesModal({ onClose }: { onClose: () => void }) {
  const locale = useLocale()
  const [data, setData] = useState<Result>()
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, reload] = useState(0)
  const [q, search] = useState(''),
    [state, filter] = useState(''),
    [page, go] = useState(1)
  const [controls, setControls] = useState(defaultControls)
  const [leader, setLeader] = useState(false),
    [shared, setShared] = useState(false)
  const [count, setCount] = useState('5')
  const [workId, setWorkId] = useState('')
  const [workQuery, setWorkQuery] = useState('')
  const [pick, setPick] = useState(false)
  const works = data?.works || []
  const selected = works.find((w) => w.id === workId)
  const remaining = data?.remainingSeats || 0
  useDialogDismiss(true, onClose, !busy)
  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    const query = new URLSearchParams({ q, state, page: String(page) })
    async function load() {
      try {
        const res = await apiFetch(`/api/team/invite-codes?${query}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(await readApiErrorMessage(res, '加载邀请码失败'))
        const result = await res.json()
        if (live) setData(result)
      } catch (e) {
        if (live) {
          setError(e instanceof Error ? e.message : '加载失败')
          setData(undefined)
        }
      } finally {
        if (live) setLoading(false)
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [q, state, page, version])
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving.current || !data || !remaining || loading) return
    const form = new FormData(e.currentTarget)
    const body = {
      label: form.get('label'),
      maxUses: Number(count),
      expiresInDays: Number(form.get('days')),
      memberDays: Number(form.get('term')) || null,
      memberControls: controls,
      projectLeader: leader,
      leaderConfirmed: leader,
      workId: workId || null,
      defaultPointMode: shared ? 'unlimited' : 'allocated',
      sharedConfirmed: shared,
      defaultDailyLimit: controls.viewer ? 0 : form.get('limit') || null,
    }
    setBusy(true)
    saving.current = true
    setError('')
    try {
      if (
        (leader || shared || controls.trashShared || controls.trashBulk) &&
        !(await confirmAction({
          title: '确认邀请权限',
          message: [
            `持码者最多可加入 ${count} 人。`,
            leader ? '组长可立项、管理项目成员及批量清理项目素材。' : '',
            shared ? '成员余额不足时会使用管理员积分。' : '',
            controls.trashShared ? '允许删除他人项目素材。' : '',
            controls.trashBulk ? '允许批量删除。' : '',
          ].join(''),
          confirmLabel: '确认生成',
        }))
      )
        return
      const res = await apiFetch('/api/team/invite-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await readApiErrorMessage(res, '生成邀请码失败'))
      notify('团队邀请码已生成', 'success')
      search('')
      filter('')
      go(1)
      reload((v) => v + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <ViewportDialogLayer>
      <div
        className="fos-overlay z-[70]"
        role="dialog"
        aria-modal="true"
        aria-label="团队邀请码管理"
        onClick={(e) => {
          if (e.target === e.currentTarget && !busy) onClose()
        }}
      >
        <div className="fos-accounts-dialog fos-dialog my-auto max-h-[90dvh] w-full min-w-0 max-w-[720px] space-y-4 overflow-y-auto p-4 text-xs leading-5 text-[var(--fos-text-1)] sm:p-6">
          <header className="flex items-start justify-between gap-2">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h3 className="text-lg font-bold">团队邀请码</h3>
              {data && (
                <p className="mt-1 text-[var(--fos-text-2)]">
                  {data.teamName} · 含主账号已用 {data.usedSeats}/{data.seatLimit} 席 · 剩余 {remaining} 席
                </p>
              )}
            </div>
            <button className={pill(false)} disabled={busy} onClick={onClose}>
              关闭
            </button>
          </header>
          {error && (
            <p role="alert" className="text-[var(--fos-danger-text)]">
              {error}{' '}
              <button className={pill(false)} onClick={() => reload((v) => v + 1)}>
                刷新
              </button>
            </p>
          )}
          <form onSubmit={create}>
            <fieldset
              disabled={busy}
              className="min-w-0 space-y-3 rounded-xl border border-[var(--fos-border-mid)] bg-[var(--fos-fill-soft)] p-3 sm:p-4"
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="col-span-2">
                  邀请名称
                  <input className={field} name="label" maxLength={64} defaultValue="成员协作邀请" />
                </label>
                <label>
                  可用人数
                  <input
                    className={field}
                    required
                    type="number"
                    min={1}
                    max={TEAM_BATCH_LIMIT}
                    value={count}
                    onChange={(e) => setCount(e.target.value)}
                  />
                </label>
                <label>
                  码有效期（天）
                  <input className={field} name="days" type="number" min={1} max={90} required defaultValue={7} />
                </label>
              </div>
              <div className="flex flex-wrap gap-1" aria-label="新成员身份">
                {['只读成员', '创作成员', '项目组长'].map((name, i) => {
                  const active = (controls.viewer ? 0 : leader ? 2 : 1) === i
                  return (
                    <button
                      key={name}
                      type="button"
                      className={pill(active)}
                      aria-pressed={active}
                      onClick={() => {
                        if (!active) {
                          setControls({ ...defaultControls, viewer: i === 0, trashOwn: i !== 0 })
                          setLeader(i === 2)
                          setShared(false)
                        }
                      }}
                    >
                      {name}
                    </button>
                  )
                })}
              </div>
              {controls.viewer ? (
                <p>仅查看已授权内容，不能编辑、生成或删除。</p>
              ) : leader ? (
                <p>组长可立项、管理项目成员及批量清理项目素材。</p>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['trashOwn', '删除本人素材'],
                      ['trashShared', '删除他人项目素材'],
                      ['trashBulk', '批量删除'],
                    ] as const
                  ).map(([key, text]) => (
                    <button
                      type="button"
                      key={key}
                      className={pill(controls[key])}
                      aria-pressed={controls[key]}
                      disabled={key !== 'trashOwn' && !controls.trashOwn}
                      onClick={() =>
                        setControls(
                          key === 'trashOwn'
                            ? { ...defaultControls, trashOwn: !controls.trashOwn }
                            : { ...controls, [key]: !controls[key] },
                        )
                      }
                    >
                      {text}
                    </button>
                  ))}
                </div>
              )}
              {!controls.viewer && (
                <>
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      aria-pressed={!shared}
                      className={pill(!shared)}
                      onClick={() => setShared(false)}
                    >
                      分配积分
                    </button>
                    <button
                      type="button"
                      aria-pressed={shared}
                      className={pill(shared)}
                      onClick={() => setShared(true)}
                    >
                      共享积分
                    </button>
                  </div>
                  <p className="text-[var(--fos-text-2)]">
                    {shared
                      ? '成员余额不足时会自动使用管理员积分。'
                      : '新成员初始为 0 积分，加入后可在账号管理中批量分配。'}
                  </p>
                </>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {!controls.viewer && (
                  <label>
                    每日积分上限
                    <input
                      className={field}
                      type="number"
                      min={0}
                      max={MAX_DAILY_POINT_LIMIT}
                      placeholder="留空不限，0 禁止生成"
                      name="limit"
                    />
                  </label>
                )}
                {!controls.viewer && (
                  <label>
                    加入多少天后转为只读
                    <input className={field} type="number" min={1} max={3650} placeholder="留空长期有效" name="term" />
                  </label>
                )}
              </div>
              <button
                type="button"
                className={`${pill(false)} max-w-full truncate`}
                aria-expanded={pick}
                onClick={() => setPick(!pick)}
              >
                自动加入项目 · {selected?.name || (workId ? '项目不可用' : '不指定')}
              </button>
              {pick && (
                <div className="max-h-40 overflow-auto">
                  <input
                    className={field}
                    placeholder="搜索项目"
                    value={workQuery}
                    onChange={(e) => setWorkQuery(e.target.value)}
                  />
                  {[{ id: '', name: '不指定' }, ...works.filter((w) => w.name.includes(workQuery))].map((w) => (
                    <div key={w.id}>
                      <button
                        type="button"
                        className={`${pill(w.id === workId)} max-w-full truncate`}
                        onClick={() => {
                          setWorkId(w.id)
                          setPick(false)
                        }}
                      >
                        {w.name}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <p className={remaining < Number(count) ? 'text-[var(--fos-warning)]' : 'text-[var(--fos-text-2)]'}>
                {data?.teamSeatsFrozen
                  ? '团队席位已冻结'
                  : `当前最多可加入 ${Math.min(remaining, Math.max(0, Number(count)))} 人，邀请码不预占席位。`}
              </p>
              <button
                className="fos-btn fos-btn-primary w-full"
                type="submit"
                disabled={loading || busy || !remaining || data?.teamSeatsFrozen || (!!workId && !selected)}
              >
                {busy ? '处理中…' : '生成团队邀请码'}
              </button>
            </fieldset>
          </form>
          <input
            className={field}
            type="search"
            value={q}
            placeholder="搜索邀请码或邀请名称"
            onChange={(e) => {
              search(e.target.value)
              go(1)
            }}
          />
          <div className="flex flex-wrap gap-1">
            {states.map(([key, text]) => (
              <button
                className={pill(state === key)}
                key={key}
                aria-pressed={state === key}
                onClick={() => {
                  filter(key)
                  go(1)
                }}
              >
                {text}
              </button>
            ))}
          </div>
          {loading ? (
            <p>正在加载…</p>
          ) : data?.codes.length ? (
            data.codes.map((row) => (
              <InviteRow
                key={row.id}
                row={row}
                locale={locale}
                workName={works.find((w) => w.id === row.policy?.workId)?.name}
                setConfirming={setBusy}
                reload={() => reload((v) => v + 1)}
              />
            ))
          ) : (
            <p>暂无匹配的邀请码</p>
          )}
          {(page > 1 || data?.hasMore) && (
            <div className="flex items-center justify-center gap-3">
              <button className={pill(false)} disabled={page === 1 || loading} onClick={() => go(page - 1)}>
                上一页
              </button>
              {page}
              <button className={pill(false)} disabled={!data?.hasMore || loading} onClick={() => go(page + 1)}>
                下一页
              </button>
            </div>
          )}
        </div>
      </div>
    </ViewportDialogLayer>
  )
}
