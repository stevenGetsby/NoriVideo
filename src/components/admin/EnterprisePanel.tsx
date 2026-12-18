'use client'
import { confirmAction } from '@/lib/ui/feedback'
import { apiFetch } from '@/lib/api-fetch'
import { Fragment, useEffect, useState, useRef } from 'react'
import {
  effective,
  modes,
  preview,
  ruleText,
  standard,
  type Assignment,
  type Mode,
  type Plan,
  type Rate,
  type Rule,
  type Template,
} from '@/lib/billing/enterprise-plan'

const endpoint = '/api/admin/accounts/pricing'
type Customer = { id: string; name: string; members: number; version: string; current?: Assignment }
type Data = {
  catalog: string
  accounts: Customer[]
  templates: (Template & { version: string; id: string })[]
  rates: Rate[]
  unavailable: string[]
  history: {
    id: string
    operatorUserId: string
    targetId: string
    createdAt: string
    reason: string
    beforeJson: unknown
    afterJson: unknown
  }[]
}
async function request(url: string, body?: unknown) {
  const response = await apiFetch(
    url,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  )
  const result = await response.json()
  if (!response.ok) throw new Error(result.message || result.error?.message || '请求失败，请重试')
  return result
}
function money(n: number | null) {
  return n == null ? '待核实' : `¥${Number(n.toFixed(8))}`
}
function Editor({
  rule,
  set,
  base = false,
  fixed = false,
  placeholder = '继承',
  label,
}: {
  rule?: Rule
  set: (v?: Rule) => void
  base?: boolean
  fixed?: boolean
  placeholder?: string
  label: string
}) {
  return (
    <span className="ep-rule">
      <select
        className="fos-input"
        aria-label={label}
        value={rule?.mode || ''}
        onChange={(e) => {
          const mode = e.target.value as Mode
          set(
            !mode
              ? undefined
              : mode === 'plus'
                ? { mode, value: 10 }
                : mode === 'discount'
                  ? { mode, value: 9 }
                  : mode === 'fixed'
                    ? { mode, value: 0 }
                    : { mode },
          )
        }}
      >
        {!base && <option value="">{placeholder}</option>}
        {Object.entries(modes).map(
          ([k, v]) =>
            (fixed || k !== 'fixed') && (
              <option key={k} value={k}>
                {v}
              </option>
            ),
        )}
      </select>
      {rule?.value !== undefined && (
        <>
          <input
            className="fos-input"
            type="number"
            min={rule.mode === 'plus' ? 0 : 0.000001}
            step="any"
            aria-label={label + '数值'}
            value={rule.value || ''}
            onChange={(e) => set({ ...rule, value: Number(e.target.value) })}
          />
          {rule.mode === 'fixed' ? '元' : rule.mode === 'plus' ? '%' : '折'}
        </>
      )}
    </span>
  )
}
export function EnterprisePanel({ initial }: { initial: string }) {
  const [data, load] = useState<Data>(),
    [error, report] = useState(''),
    [focusAccount, focus] = useState(initial),
    [saved, notify] = useState('')
  useEffect(() => {
    request(endpoint)
      .then(load)
      .catch((e) => report(e.message))
  }, [])
  return (
    <section className="audit-panel nori-admin-panel ep">
      <h2>企业定价管理</h2>
      <p role="status">{error || saved || (!data ? '正在加载价格…' : '')}</p>
      {data && (
        <Pricing
          key={data.history[0]?.id || 'new'}
          data={data}
          initial={focusAccount}
          done={async (id, message) => {
            notify(message)
            const next = await request(endpoint)
            focus(id)
            load(next)
          }}
        />
      )}
    </section>
  )
}
function Pricing({
  data: d,
  initial,
  done,
}: {
  data: Data
  initial: string
  done: (id: string, message: string) => Promise<void>
}) {
  const [tab, view] = useState('客户独立定价'),
    [ids, select] = useState<string[]>([]),
    [template, pick] = useState(''),
    [name, rename] = useState(''),
    [plan, update] = useState<Plan>(standard),
    [local, override] = useState<Plan['overrides']>({}),
    [query, search] = useState(''),
    [reason, note] = useState(''),
    [busy, lock] = useState(false),
    [error, report] = useState(''),
    [client, toggle] = useState(false),
    [stats, result] = useState<Record<string, number>>({})
  const saving = useRef(false)
  const editing = tab === '定价模板',
    team = tab === '客户独立定价',
    selected = d.accounts.filter((a) => ids.includes(a.id)),
    source = d.templates.find((t) => t.id === template),
    policy = { ...plan, overrides: { ...plan.overrides, ...local } }
  const current = selected[0],
    previous = current?.current ? effective(current.current) : standard()
  const missing = d.rates.filter((r) => preview(policy, r) === null)
  const fixedCount = d.rates.filter((r) => policy.overrides[r.key]?.mode === 'fixed').length
  const exceptions = d.rates.filter((r) => policy.overrides[r.key] || policy.overrides[r.model]).length
  const changed = d.rates.filter((r) => preview(previous, r) !== preview(policy, r)).length
  const blocked = missing.length
    ? `还有 ${missing.length} 个规格无法报价，请先处理缺价。`
    : editing && !name.trim()
      ? '请填写模板名称。'
      : team && !selected.length
        ? '请选择管理账号。'
        : !reason.trim()
          ? '填写原因后即可确认。'
          : ''
  const risk = d.rates.filter((r) => r.cost === null || (preview(policy, r) ?? 0) < r.cost)
  function reset(t?: typeof source) {
    pick(t?.id || '')
    rename(t?.name || '')
    update(t?.plan || standard())
    override({})
    note('')
    report('')
    toggle(false)
    search('')
  }
  function account(id: string) {
    reset()
    const a = d.accounts.find((x) => x.id === id)
    select(a ? [id] : [])
    if (a?.current) update(effective(a.current))
  }
  useEffect(() => {
    account(initial || d.accounts[0]?.id)
  }, [])
  useEffect(() => {
    let active = true
    result({})
    if (tab === '团队经营统计' && current)
      request(endpoint + '?results=' + encodeURIComponent(current.id))
        .then((s) => {
          if (active) result(s)
        })
        .catch((e) => {
          if (active) report(e.message)
        })
    return () => {
      active = false
    }
  }, [current, tab])
  const inherit = team && !!source
  async function agreement(model?: string) {
    if (
      missing.length ||
      !(await confirmAction({
        title: '锁定固定协议价？',
        message: '锁定后，价格不再跟随采购成本或默认计费方式变化。如果只需按成本计费，请取消。',
        details: [['适用范围', model ? d.rates.find((r) => r.model === model)?.label || model : '全部规格']],
        confirmLabel: '锁定协议价',
        focusCancel: true,
      }))
    )
      return
    const next = { ...(inherit ? local : plan.overrides) }
    for (const row of d.rates) {
      if (model && row.model !== model) continue
      next[row.key] = { mode: 'fixed', value: preview(policy, row) ?? row.retail }
    }
    if (inherit) override(next)
    else update({ ...plan, overrides: next })
  }
  function change(key: string, v?: Rule) {
    const next = { ...(inherit ? local : plan.overrides) }
    if (v) next[key] = v
    else delete next[key]
    if (inherit) override(next)
    else update({ ...plan, overrides: next })
  }
  async function save(disabled = false) {
    if (saving.current) return
    const who = editing ? name : selected.map((a) => a.name).join('、')
    saving.current = true
    try {
      const action = disabled ? '停用模板' : editing ? '保存模板' : '发布价格'
      if (
        !(await confirmAction({
          title: action,
          message: editing
            ? '已应用此模板的客户价格保持不变。'
            : '将覆盖所选客户的原方案和例外。新价格仅用于新任务，已提交任务仍按原价结算。',
          details: editing
            ? [['模板名称', who]]
            : [
                ['管理账号', who],
                ['默认计费', ruleText(plan.base)],
                [
                  '影响范围',
                  `${selected.length} 个客户 · ${selected.reduce((sum, a) => sum + a.members, 0)} 个子账号`,
                ],
                ['规格例外', `${exceptions} 项，其中固定价 ${fixedCount} 项`],
              ],
          confirmLabel: disabled ? '确认停用' : editing ? '保存模板' : '确认发布',
          focusCancel: true,
        }))
      )
        return
      if (
        !disabled &&
        risk.length &&
        !(await confirmAction({
          title: '请核对价格风险',
          message: `有 ${risk.length} 个规格低于成本或缺少成本报价。继续操作表示你已确认并接受相关风险。`,
          details: [[editing ? '模板名称' : '管理账号', who]],
          danger: true,
          cancelLabel: '返回核对',
          confirmLabel: editing ? '仍要保存' : '仍要发布',
        }))
      )
        return
      lock(true)
      report('')
      await request(endpoint, {
        targets: editing ? [] : selected.map(({ id, version }) => ({ id, version })),
        catalog: d.catalog,
        version: source?.version || '',
        reason,
        confirmed: !!risk.length,
        plan,
        local,
        template,
        name,
        disabled,
      })
      await done(
        current?.id || '',
        editing ? '模板已保存，客户价格未更改。' : `已发布至${who}，新任务按新方案计费，已提交任务保留原价。`,
      )
    } catch (e) {
      report(String(e))
    } finally {
      saving.current = false
      lock(false)
    }
  }
  const filtered = d.rates.filter((r) =>
    [r.label, r.model, r.spec].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const labels: Record<string, string> = {
    paid: '订单净实收',
    balance: '钱包余额',
    frozen: '冻结',
    recharge: '充值流水',
    grants: '其中平台人工发放',
    platform_cover: '平台承担',
    platform_reclaim: '平台收回',
    spent: '模型消费',
    known: '有成本记录的消费',
    cost: '已记录采购成本',
    margin: '消费毛利',
    count: '消费笔数',
    missing: '缺成本笔数',
  }
  return (
    <fieldset disabled={busy}>
      <div className="audit-tabs">
        {['客户独立定价', '定价模板', '调价审计', '团队经营统计'].map((t) => (
          <button
            key={t}
            className="fos-btn"
            aria-pressed={t === tab}
            onClick={() => {
              view(t)
              account(current?.id || d.accounts[0]?.id)
              if (t === '定价模板') reset()
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {!editing && (
        <div className="ep-tools">
          <label>
            管理账号
            <select className="fos-input" value={current?.id || ''} onChange={(e) => account(e.target.value)}>
              {d.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.members} 个子账号
                </option>
              ))}
            </select>
          </label>
          {team && <small>直属子账号自动继承，含之后加入的成员</small>}
        </div>
      )}
      {tab === '团队经营统计' ? (
        <>
          <p>
            按当前团队账号汇总历史，单位为元。净实收已减成功退款。充值流水可能含人工发放，不计为订单收入。消费毛利仅计算有成本记录的消费。
          </p>
          <div className="ep-results">
            {Object.entries(labels).map(([k, label]) => (
              <div key={k}>
                {label}
                <strong>
                  {!Object.keys(stats).length
                    ? '—'
                    : k === 'count' || k === 'missing'
                      ? stats[k]
                      : money(stats[k] || 0)}
                </strong>
              </div>
            ))}
          </div>
        </>
      ) : tab === '调价审计' ? (
        <>
          {d.history
            .filter((h) => h.targetId === current?.id || d.templates.some((t) => t.id === h.targetId))
            .map((h) => (
              <details key={h.id}>
                <summary>
                  {new Date(h.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} ·{' '}
                  {d.templates.find((t) => t.id === h.targetId)?.name || current?.name} · {h.reason}
                </summary>
                操作人 {h.operatorUserId} · 版本 {h.id}
                <pre>{JSON.stringify({ 变更前: h.beforeJson, 变更后: h.afterJson }, null, 2)}</pre>
              </details>
            ))}
        </>
      ) : (
        <>
          {team && current && (
            <div className="ep-summary">
              <div>
                <small>当前生效 · {selected.length === 1 ? current.name : `${selected.length} 个客户`}</small>
                <strong>{selected.length === 1 ? ruleText(previous.base) : '多客户'}</strong>
                {selected.length === 1 && <span>{Object.keys(previous.overrides).length} 条例外规则</span>}
              </div>
              <div>
                <small>待发布 · 默认计费</small>
                <strong>{ruleText(plan.base)}</strong>
                <span>
                  {d.rates.length - exceptions} 项跟随默认，{exceptions} 项例外
                  {fixedCount ? `（含 ${fixedCount} 项固定价）` : ''}
                </span>
              </div>
              <div>
                <small>影响范围</small>
                <strong>{selected.reduce((n, a) => n + a.members, 0)} 个子账号</strong>
                <span>{selected.length === 1 ? `${changed} 项报价有变化` : '查看下方各客户变价数量'}</span>
              </div>
            </div>
          )}
          <div className="ep-tools">
            <label>
              定价模板
              <select
                className="fos-input"
                value={template}
                onChange={(e) => {
                  if (!e.target.value) select(ids.slice(0, 1))
                  reset(d.templates.find((t) => t.id === e.target.value))
                }}
              >
                <option value="">{editing ? '新建模板' : '自定义方案'}</option>
                {d.templates
                  .filter((t) => editing || !t.disabled)
                  .map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.name}
                      {t.disabled ? ' · 停用' : ''}
                    </option>
                  ))}
              </select>
            </label>

            {editing && (
              <label>
                模板名称
                <input className="fos-input" maxLength={60} value={name} onChange={(e) => rename(e.target.value)} />
              </label>
            )}
            <label>
              默认计费方式
              {inherit ? (
                <strong>{ruleText(plan.base)}</strong>
              ) : (
                <Editor base label="默认方式" rule={plan.base} set={(base) => base && update({ ...plan, base })} />
              )}
            </label>
            <button
              className="fos-btn"
              onClick={() => {
                if (team) view('定价模板')
                pick('')
                rename(name ? name + ' 副本' : '')
                update(policy)
                override({})
                note('')
              }}
            >
              {editing ? '复制为新模板' : '另存为模板'}
            </button>
            <button
              className="fos-btn"
              onClick={() => {
                select(ids.slice(0, 1))
                reset()
              }}
            >
              恢复标准价
            </button>
          </div>
          {team && selected.length > 1 && (
            <details>
              <summary>查看各客户原方案及变价数量</summary>
              {selected.map((a) => {
                const old = a.current ? effective(a.current) : standard()
                return (
                  <p key={a.id}>
                    {a.name} · {ruleText(old.base)} ·{' '}
                    {d.rates.filter((r) => preview(old, r) !== preview(policy, r)).length} 项变价
                  </p>
                )
              })}
            </details>
          )}
          {inherit && (
            <details>
              <summary>
                批量应用 · 已选 {ids.length} 个客户，{selected.reduce((n, a) => n + a.members, 0)} 个子账号
              </summary>
              {d.accounts.map((a) => (
                <label key={a.id}>
                  <input
                    type="checkbox"
                    disabled={current?.id === a.id && ids.length === 1}
                    checked={ids.includes(a.id)}
                    onChange={(e) => select(e.target.checked ? [...ids, a.id] : ids.filter((id) => id !== a.id))}
                  />
                  {a.name}　
                </label>
              ))}
            </details>
          )}
          <p>
            {plan.base.mode === 'cost'
              ? '按成本计费会跟随采购报价变化。处理缺价规格后，填写原因并发布即可，无需设置协议价。'
              : plan.base.mode === 'plus'
                ? '客户价 = 采购成本 ×（1 + 加成百分比）。'
                : plan.base.mode === 'discount'
                  ? '按标准销售价打折，输入 9 表示九折。'
                  : '跟随平台标准销售价。'}
          </p>
          {exceptions > 0 && (
            <p className="ep-risk">
              {exceptions} 个规格有单独规则，不跟随默认方式。
              {!inherit && (
                <button
                  className="fos-btn"
                  onClick={async () => {
                    if (
                      await confirmAction({
                        title: '清除全部例外和固定价？',
                        message: '清除后所有规格将跟随默认计费方式。发布前不影响线上价格。',
                        danger: true,
                        confirmLabel: '清除例外',
                      })
                    ) {
                      update({ ...plan, overrides: {} })
                      override({})
                    }
                  }}
                >
                  清除例外，全部跟随默认
                </button>
              )}
            </p>
          )}
          {missing.length > 0 && (
            <p className="ep-risk">
              以下规格无法按当前规则报价，请先设置例外。{missing.map((r) => `${r.label}（${r.spec}）`).join('、')}{' '}
              <button
                className="fos-btn"
                onClick={() => {
                  const next = { ...(inherit ? local : plan.overrides) }
                  for (const r of missing) next[r.key] = { mode: 'retail' }
                  if (inherit) override(next)
                  else update({ ...plan, overrides: next })
                }}
              >
                这些规格使用标准销售价
              </button>
            </p>
          )}
          {!client && (
            <div className="ep-publish">
              <label>
                {editing ? '模板保存原因' : '调价原因（必填）'}
                <input
                  className="fos-input"
                  maxLength={200}
                  placeholder={editing ? '填写模板用途' : '填写本次调价原因'}
                  value={reason}
                  onChange={(e) => note(e.target.value)}
                />
              </label>
              {editing && source && !source.disabled && (
                <button className="fos-btn" disabled={!reason.trim()} onClick={() => save(true)}>
                  停用模板
                </button>
              )}
              <button
                className="fos-btn fos-btn-primary"
                disabled={!!blocked || selected.length > 200}
                onClick={() => save()}
              >
                {busy
                  ? '保存中…'
                  : editing
                    ? '仅保存模板，不应用'
                    : '确认发布至 ' + (selected.length === 1 ? current.name : `${selected.length} 个客户`)}
              </button>
              <p role="status">
                {blocked || (editing ? '不会修改已应用的客户价格。' : '发布并确认后对新任务生效。')}
                {risk.length > 0 && ` ${risk.length} 项低于成本或成本未知，需确认风险。`}
              </p>
              {error && (
                <span role="alert" className="ep-risk">
                  {error}
                </span>
              )}
            </div>
          )}
          {!client && (
            <details className="ep-advanced">
              <summary>高级设置 · 独立协议价</summary>
              <p>
                协议价会锁定金额。只调整个别规格时，直接在表格中选择独立协议价。规格规则优先于模型规则，模型规则优先于默认方式。
              </p>
              <button className="fos-btn" disabled={!!missing.length} onClick={() => agreement()}>
                将全部预览价转为固定协议价
              </button>
            </details>
          )}
          <div className="ep-tools">
            <input
              className="fos-input"
              type="search"
              aria-label="搜索模型"
              placeholder="搜索模型或规格"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button className="fos-btn" aria-pressed={client} onClick={() => toggle(!client)}>
              {client ? '返回管理视角' : '客户视角'}
            </button>
            {!client && (
              <span role="status" className={risk.length ? 'ep-risk' : ''}>
                {risk.length} 项低于成本或成本未知
              </span>
            )}
          </div>
          {d.unavailable.length > 0 && <p>暂无可预览报价 · {d.unavailable.join('、')}</p>}
          <div className="audit-scroll">
            <table>
              <thead>
                <tr>
                  <th>模型 / 规格</th>
                  <th>单位</th>
                  {!client && (
                    <>
                      <th>采购成本</th>
                      <th>标准售价</th>
                      {team && <th>当前生效价</th>}
                      <th>覆盖规则</th>
                    </>
                  )}
                  <th>{client ? '价格' : '待发布价'}</th>
                  {!client && <th>毛利 / 毛利率</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((r, i) => {
                  const n = preview(policy, r),
                    m = r.cost !== null && n ? n - r.cost : null
                  const field = (key: string, label: string) => (
                    <Editor
                      label={label}
                      fixed={key === r.key}
                      placeholder={inherit && plan.overrides[key] ? ruleText(plan.overrides[key]) : '继承'}
                      rule={(inherit ? local : plan.overrides)[key]}
                      set={(v) => change(key, v)}
                    />
                  )
                  return (
                    <Fragment key={r.key}>
                      {filtered[i - 1]?.model !== r.model && (
                        <tr>
                          <th colSpan={10}>
                            {r.label}　
                            {!client && (
                              <>
                                {field(r.model, r.label)}{' '}
                                <button
                                  className="fos-btn"
                                  disabled={!!missing.length}
                                  onClick={() => agreement(r.model)}
                                >
                                  按规格设协议价
                                </button>
                              </>
                            )}
                          </th>
                        </tr>
                      )}
                      <tr>
                        <td>{r.spec}</td>
                        <td>每{r.unit}</td>
                        {!client && (
                          <>
                            <td>{money(r.cost)}</td>
                            <td>{money(r.retail)}</td>
                            {team && <td>{selected.length === 1 ? money(preview(previous, r)) : '多客户'}</td>}
                            <td>{field(r.key, r.label + r.spec)}</td>
                          </>
                        )}
                        <td>
                          <strong>{money(n)}</strong>
                        </td>
                        {!client && (
                          <td className={m === null || m < 0 ? 'ep-risk' : ''}>
                            {money(m)} {m !== null && n ? ` / ${((100 * m) / n).toFixed(1)}%` : ''}
                          </td>
                        )}
                      </tr>
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          {!client && (
            <button
              className="fos-btn"
              onClick={(e) =>
                e.currentTarget.closest('fieldset')?.querySelector<HTMLInputElement>('.ep-publish input')?.focus()
              }
            >
              返回{editing ? '模板保存' : '调价发布'}区
            </button>
          )}
        </>
      )}
      <span role="alert" className="ep-risk">
        {error}
      </span>
    </fieldset>
  )
}
