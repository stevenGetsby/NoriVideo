'use client'
import { useState, useEffect, useRef } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import {
  groups,
  channels,
  phases,
  scopes,
  visible,
  type Audience,
  type Notice,
  type Reader,
} from '@/lib/system/publication'
import type { consoleData } from '@/lib/system/operations'

type Data = Awaited<ReturnType<typeof consoleData>>
type Note = Data['notes'][number]
const status: Record<string, string> = {
  draft: '草稿',
  pending: '待审核',
  approved: '待发布',
  published: '已发布',
  withdrawn: '已撤回',
}
const steps: Record<string, string[]> = {
  draft: ['submit'],
  pending: ['reject', 'approve'],
  approved: ['revise', 'publish'],
  published: ['withdraw'],
  withdrawn: [],
}
const actions: Record<string, string> = {
  submit: '提交审核',
  reject: '退回草稿',
  approve: '审核通过',
  publish: '发布',
  withdraw: '立即撤回',
  revise: '重新编辑',
  write: '保存草稿',
}
function choices(items: Record<string, string>) {
  return Object.entries(items).map(([k, v]) => (
    <option key={k} value={k}>
      {v}
    </option>
  ))
}
const endpoint = '/api/admin/accounts/operations'
async function call(body?: unknown) {
  const r = await apiFetch(
    endpoint,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  )
  const v = await r.json()
  if (!r.ok) throw new Error(v.message || v.error?.message || '操作失败，请刷新后再试。')
  return v
}
function time(value: Date | number) {
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
}
export function OperationsPanel() {
  const [d, load] = useState<Data>(),
    [tab, view] = useState('系统维护'),
    [message, notify] = useState(''),
    [busy, setBusy] = useState(false),
    [confirm, ask] = useState<{ label: string; payload: unknown }>(),
    [editing, edit] = useState<Note>(),
    [tick, reset] = useState(0)
  const lock = useRef(false),
    dialog = useRef<HTMLDialogElement>(null)
  const [phase, choose] = useState('notice'),
    [scope, range] = useState('all'),
    [start, schedule] = useState(''),
    [minutes, duration] = useState(10),
    [lead, advance] = useState(5)
  async function refresh() {
    load(await call())
  }
  useEffect(() => {
    refresh().catch((e) => notify(String(e)))
  }, [])
  useEffect(() => {
    if (confirm) dialog.current?.showModal()
    else dialog.current?.close()
  }, [confirm])
  async function send(payload: unknown) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    notify('')
    try {
      await call(payload)
      ask(undefined)
      edit(undefined)
      reset((i) => i + 1)
      notify('操作已记录')
      await refresh()
    } catch (e) {
      ask(undefined)
      notify(String(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function maintenance(clear = false) {
    const target = clear ? 'normal' : phase
    ask({
      label: `确认切换为「${phases[target as keyof typeof phases]}」？${clear ? '' : '用户只会看到通用系统提示。'}`,
      payload: {
        action: 'window',
        phase: target,
        scope,
        start: clear || !start ? 0 : Date.parse(start + '+08:00'),
        minutes: clear ? 1 : minutes,
        lead: clear ? 0 : lead,
        version: d?.maintenance.version,
      },
    })
  }
  const w = d?.maintenance.window
  return (
    <section className="lm-ops nori-admin-panel">
      <div className="lm-line lm-nav">
        {['系统维护', '内部版本', '用户更新', '操作记录'].map((t) => (
          <button className="fos-btn" aria-pressed={t === tab} key={t} onClick={() => view(t)}>
            {t}
          </button>
        ))}
        <button className="fos-btn" disabled={busy} onClick={() => refresh().catch((e) => notify(String(e)))}>
          刷新状态
        </button>
      </div>
      <p role="status">{message}</p>
      {d && (
        <fieldset disabled={busy}>
          {tab === '系统维护' ? (
            <>
              <article className="lm-current">
                <h3>{phases[d.maintenance.phase]}</h3>
                {w && w.phase !== 'normal' && (
                  <p>
                    {scopes[w.scope]} · {time(w.start)} 至 {time(w.end)}
                  </p>
                )}
                <p>
                  {d.tasks.length
                    ? d.tasks
                        .map((t) => `${t.type} ${t.status === 'queued' ? '排队' : '运行中'} ${t._count}`)
                        .join('　')
                    : '当前没有排队或运行中的任务'}
                </p>
                {w && w.phase !== 'normal' && w.end > Date.now() && (
                  <button className="fos-btn" onClick={() => maintenance(true)}>
                    立即解除或取消预约
                  </button>
                )}
              </article>
              <h3>安排维护</h3>
              <div className="lm-line lm-schedule">
                <label>
                  维护阶段
                  <select className="fos-input" value={phase} onChange={(e) => choose(e.target.value)}>
                    {choices({ notice: phases.notice, drain: phases.drain, offline: phases.offline })}
                  </select>
                </label>
                <label>
                  影响范围
                  <select
                    disabled={phase === 'offline'}
                    className="fos-input"
                    value={phase === 'offline' ? 'all' : scope}
                    onChange={(e) => range(e.target.value)}
                  >
                    {choices(scopes)}
                  </select>
                </label>
                <label>
                  开始时间（北京时间，留空立即）
                  <input
                    className="fos-input"
                    type="datetime-local"
                    value={start}
                    onChange={(e) => schedule(e.target.value)}
                  />
                </label>
                <label>
                  提前预告（分钟）
                  <input
                    type="number"
                    value={lead}
                    className="fos-input"
                    onChange={(e) => advance(+e.target.value)}
                  />
                </label>
                <label>
                  最长持续（分钟）
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={minutes}
                    className="fos-input"
                    onChange={(e) => duration(+e.target.value)}
                  />
                </label>
              </div>
              <p>
                仅预告不限制生成。暂停时已有任务继续执行。全站维护会覆盖创作页面，请先给用户留出保存时间。到期自动解除，超过预计时间请及时续期。
              </p>
              <button className="fos-btn fos-btn-primary" onClick={() => maintenance()}>
                确认维护计划
              </button>
            </>
          ) : tab === '用户更新' ? (
            <>
              <Composer
                key={`${editing?.id || 'new'}-${tick}`}
                note={editing}
                accounts={d.accounts}
                save={send}
                cancel={() => edit(undefined)}
              />
              {d.notes.map((n) => (
                <Review
                  key={n.id + n.revision}
                  item={n}
                  accounts={d.accounts}
                  edit={() => edit(n)}
                  act={(step) =>
                    ask({
                      label: `${actions[step]}「${n.title}」 · ${groups[(n.audience as Audience).group]} · ${(n.placements as Notice['placements']).map((k) => channels[k]).join('、')}${step === 'publish' ? '。确认对外发布？' : '？'}`,
                      payload: {
                        action: 'transition',
                        id: n.id,
                        revision: n.revision,
                        step,
                        reviewed: step === 'approve',
                        confirm: step === 'publish',
                      },
                    })
                  }
                />
              ))}
            </>
          ) : (
            <>
              <p>最近 200 条操作中的{tab} · 仅最高管理员可见</p>
              {d.history
                .filter((h) => (h.scope === 'internal_release') === (tab === '内部版本'))
                .map((h) => (
                  <details key={h.id}>
                    <summary>
                      {time(h.createdAt)} · {actions[h.action] || phases[h.action as keyof typeof phases] || h.action}{' '}
                      · {h.targetId}
                    </summary>
                    操作人 {h.operatorUserId}
                    <pre>{JSON.stringify(h.afterJson, null, 2)}</pre>
                  </details>
                ))}
            </>
          )}
        </fieldset>
      )}
      <dialog ref={dialog} className="lm-alert" onCancel={() => ask(undefined)}>
        <h3>{confirm?.label}</h3>
        <div className="lm-line">
          <button className="fos-btn" onClick={() => ask(undefined)}>
            取消
          </button>
          <button
            className="fos-btn fos-btn-primary"
            disabled={busy}
            onClick={() => confirm && send(confirm.payload)}
          >
            确认操作
          </button>
        </div>
      </dialog>
    </section>
  )
}
function Composer({
  note,
  accounts,
  save,
  cancel,
}: {
  note?: Note
  accounts: Data['accounts']
  save: (v: unknown) => void
  cancel: () => void
}) {
  const [title, name] = useState(note?.title || ''),
    [body, text] = useState(note?.body || ''),
    [group, target] = useState<string>((note?.audience as Audience)?.group || ''),
    [ids, pick] = useState<string[]>((note?.audience as Audience)?.ids || []),
    [placements, set] = useState<string[]>((note?.placements as string[]) || []),
    [info, show] = useState('')
  const content = { title, body, audience: { group, ids }, placements }
  const targeted = ['team', 'user'].includes(group)
  const disabled = !group || !title.trim() || !body.trim() || !placements.length || (targeted && !ids.length)
  return (
    <article onChange={() => show('')}>
      <h3>{note ? '编辑草稿' : '单独编写用户更新'}</h3>
      <p>只允许纯文本，不可包含定价、供应商、客户隐私、内部技术信息或链接。</p>
      <input
        className="fos-input"
        aria-label="更新标题"
        placeholder="更新标题"
        value={title}
        maxLength={80}
        onChange={(e) => name(e.target.value)}
      />
      <textarea
        className="fos-input"
        aria-label="正文"
        rows={4}
        maxLength={3000}
        placeholder="仅填写用户需要了解的变化"
        value={body}
        onChange={(e) => text(e.target.value)}
      />
      <div className="lm-line">
        <select
          className="fos-input"
          aria-label="发布范围"
          value={group}
          onChange={(e) => {
            target(e.target.value)
            pick([])
          }}
        >
          <option value="">请选择发布范围</option>
          {choices(groups)}
        </select>
        {targeted && (
          <select
            className="fos-input"
            aria-label="选择接收账号"
            value=""
            onChange={(e) => {
              if (e.target.value) pick([...ids, e.target.value])
            }}
          >
            <option value="">添加接收账号</option>
            {accounts
              .filter(
                (a) =>
                  !ids.includes(a.id) &&
                  (group === 'user' || (a.accountLayer === 'team_admin' && a.billingOrigin === 'b2b_managed')),
              )
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.id}
                </option>
              ))}
          </select>
        )}
        {ids.map((id) => (
          <button className="fos-btn" key={id} onClick={() => pick(ids.filter((x) => x !== id))}>
            {accounts.find((a) => a.id === id)?.name || id} ×
          </button>
        ))}
      </div>
      <div className="lm-line">
        {Object.entries(channels).map(([k, v]) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={placements.includes(k)}
              onChange={(e) => set(e.target.checked ? [...placements, k] : placements.filter((x) => x !== k))}
            />{' '}
            {v}
          </label>
        ))}
      </div>
      <div className="lm-line">
        <button
          className="fos-btn"
          disabled={disabled}
          onClick={async () => {
            try {
              const { risk } = await call({ action: 'scan', content })
              show(
                risk === 'blocked'
                  ? '禁止发布，请移除敏感信息或链接。'
                  : risk === 'review'
                    ? '包含需要重点复核的内容。'
                    : '未命中拦截规则，仍需人工审核。',
              )
            } catch (e) {
              show(String(e))
            }
          }}
        >
          检查内容
        </button>
        <button
          className="fos-btn fos-btn-primary"
          disabled={disabled}
          onClick={() => save({ action: 'write', id: note?.id, revision: note?.revision || 0, content })}
        >
          仅保存草稿
        </button>
        {note && (
          <button className="fos-btn" onClick={cancel}>
            取消编辑
          </button>
        )}
        <span role="status">{info}</span>
      </div>
    </article>
  )
}
function Review({
  item: n,
  accounts,
  edit,
  act,
}: {
  item: Note
  accounts: Data['accounts']
  edit: () => void
  act: (k: string) => void
}) {
  const [who, pick] = useState(''),
    [checked, check] = useState(false)
  const audience = n.audience as Audience,
    recipient: Reader | undefined = accounts.find((a) => a.id === who)
  const ids = audience.ids.map((id) => `${accounts.find((a) => a.id === id)?.name || '不可用'} · ${id}`)
  const matched = accounts.filter((a) => visible(audience, a))
  return (
    <article>
      <small>
        {status[n.state]} · {groups[audience.group]} · 当前匹配 {matched.length} 人 ·{' '}
        {(n.placements as Notice['placements']).map((k) => channels[k]).join('、')}
      </small>
      {ids.length > 0 && <p>接收范围　{ids.join('、')}</p>}
      <h3>{n.title}</h3>
      <p>{n.body}</p>
      {n.risk !== 'clear' && (
        <strong className="lm-warn">{n.risk === 'review' ? '请重点复核权益与敏感用语' : '命中禁止发布规则'}</strong>
      )}
      <div className="lm-line">
        <select className="fos-input" aria-label="按账号预览" value={who} onChange={(e) => pick(e.target.value)}>
          <option value="">按账号预览</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.accountLayer} · {a.id}
            </option>
          ))}
        </select>
      </div>
      {recipient && (
        <blockquote>
          {visible(audience, recipient) ? (
            <>
              <strong>{n.title}</strong>
              <p>{n.body}</p>
            </>
          ) : (
            '此账号不可见'
          )}
        </blockquote>
      )}
      {n.state === 'pending' && (
        <label>
          <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} />{' '}
          已人工核对正文、范围和通知方式，确认没有敏感信息
        </label>
      )}
      <div className="lm-line">
        {n.state === 'draft' && (
          <button className="fos-btn" onClick={edit}>
            编辑
          </button>
        )}
        {steps[n.state]?.map((k) => (
          <button
            key={k}
            disabled={(k === 'approve' && !checked) || (k === 'publish' && !matched.length)}
            className="fos-btn"
            onClick={() => act(k)}
          >
            {actions[k]}
          </button>
        ))}
      </div>
    </article>
  )
}
