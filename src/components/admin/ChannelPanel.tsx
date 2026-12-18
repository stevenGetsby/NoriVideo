'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import type { channelReport } from '@/lib/invites/channel-report'
import { localTime, type Adjustment } from './CreditActions'

type Json<T> = T extends Date ? string : T extends object ? { [K in keyof T]: Json<T[K]> } : T
type Report = Json<Awaited<ReturnType<typeof channelReport>>>
type Person = Report['rows'][number]
type Finance = { adjustments: Adjustment[]; accounts: { id: string; name: string }[] }
const yuan = (v: number) => `¥${v.toFixed(4).replace(/(\.\d\d)00$/, '$1')}`
const match = (q: string, ...values: unknown[]) =>
  values.some((v) =>
    String(v ?? '')
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  )
function download(name: string, rows: unknown[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const text = String(cell ?? '').replaceAll('"', '""')
          return `"${typeof cell === 'string' && /^\s*[=+@-]/.test(text) ? "'" : ''}${text}"`
        })
        .join(','),
    )
    .join('\r\n')
  const el = document.createElement('a')
  el.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  el.download = `${name}.csv`
  el.click()
  setTimeout(() => URL.revokeObjectURL(el.href), 1000)
}
function Grid({ titles, rows }: { titles: string[]; rows: ReactNode[][] }) {
  const [page, setPage] = useState(0)
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 30) - 1))
  if (!rows.length) return <p className="audit-empty">暂无匹配记录</p>
  return (
    <>
      <div className="audit-scroll">
        <table>
          <thead>
            <tr>
              {titles.map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(current * 30, current * 30 + 30).map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 30 && (
        <div className="audit-tabs">
          <button disabled={!current} onClick={() => setPage(current - 1)}>
            上一页
          </button>
          {current + 1} / {Math.ceil(rows.length / 30)} · {rows.length} 条
          <button disabled={(current + 1) * 30 >= rows.length} onClick={() => setPage(current + 1)}>
            下一页
          </button>
        </div>
      )}
    </>
  )
}
function FinancePanel({ data }: { data: Finance }) {
  const [q, search] = useState(''),
    [type, choose] = useState(''),
    [start, from] = useState(''),
    [end, to] = useState('')
  const names = new Map(data.accounts.map((a) => [a.id, a.name]))
  const rows = data.adjustments.filter((r) => {
    const day = new Date(Date.parse(r.createdAt) + 28800000).toISOString().slice(0, 10)
    return (
      (!type || r.action === type) &&
      (!start || day >= start) &&
      (!end || day <= end) &&
      match(
        q,
        r.targetId,
        r.operatorUserId,
        names.get(r.targetId),
        names.get(r.operatorUserId),
        r.reason,
        ...Object.values(r.afterJson),
      )
    )
  })
  const sum = (action: string) =>
    rows.filter((r) => r.action === action).reduce((n, r) => n + Math.round(r.afterJson.points * 10000), 0) / 10000
  const grant = sum('personal_grant'),
    reclaim = sum('personal_reclaim')
  const titles = ['北京时间', '用户', '操作人', '变动积分', '来源', '可用余额变化', '原因', '流水号']
  const values = rows.map((r) => {
    const a = r.afterJson
    return [
      localTime(r.createdAt),
      names.get(r.targetId) || a.name,
      names.get(r.operatorUserId) || a.operator,
      r.action === 'personal_grant' ? a.points : -a.points,
      `${a.source} ${a.redemption}`,
      `${r.beforeJson.balance} → ${a.balance}`,
      r.reason,
      a.transactionId,
    ]
  })
  return (
    <>
      <h2>个人积分调账记录</h2>
      <p>仅统计本功能启用后的成功操作。按北京时间筛选，单位为积分，不计入用户实付或模型消费。</p>
      <div className="audit-tools">
        <input
          aria-label="搜索调账记录"
          className="fos-input"
          placeholder="用户、操作人、来源、原因或流水号"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select className="fos-input" aria-label="调账类型" onChange={(e) => choose(e.target.value)}>
          <option value="">全部操作</option>
          <option value="personal_grant">发放</option>
          <option value="personal_reclaim">收回</option>
        </select>
        <input
          type="date"
          className="fos-input"
          aria-label="起始日期"
          value={start}
          onChange={(e) => from(e.target.value)}
        />
        至
        <input
          type="date"
          aria-label="结束日期"
          className="fos-input"
          value={end}
          onChange={(e) => to(e.target.value)}
        />
        <button
          className="fos-btn"
          disabled={!rows.length}
          onClick={() =>
            download('个人积分调账', [
              [
                ...titles,
                '用户ID',
                '操作人ID',
                '操作时用户名',
                '操作时管理员',
                '来源记录ID',
                '原笔操作前',
                '原笔操作后',
                '审计编号',
              ],
              ...values.map((v, i) => {
                const r = rows[i]
                return [
                  ...v,
                  r.targetId,
                  r.operatorUserId,
                  r.afterJson.name,
                  r.afterJson.operator,
                  r.afterJson.bucketId,
                  r.beforeJson.remaining,
                  r.afterJson.remaining,
                  r.id,
                ]
              }),
            ])
          }
        >
          导出 CSV
        </button>
      </div>
      <strong>
        {rows.length} 笔　发放 {grant}　收回 {reclaim}　净变动 {Number((grant - reclaim).toFixed(4))}
      </strong>
      <Grid key={q + type + start + end} titles={titles} rows={values} />
    </>
  )
}
function Channels({ data, reload }: { data: Report; reload: () => void }) {
  const [tab, show] = useState('人员关系'),
    [q, search] = useState(''),
    [selected, select] = useState(''),
    [filter, setFilter] = useState(''),
    [issuer, setIssuer] = useState(''),
    [batch, setBatch] = useState('')
  const [editing, edit] = useState<{ action: string; targetId: string; version: string } | null>(null),
    [reason, write] = useState(''),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const people = new Map(data.rows.map((p) => [p.id, p])),
    name = (id?: string | null) => (id ? people.get(id)?.name || id : '未记录')
  const status = (value: string) =>
    (
      ({
        FROZEN: '冻结',
        AVAILABLE: '可结算',
        SETTLED: '已结算',
        CLAWED_BACK: '退款冲销',
        RISK_HOLD: '风控暂缓',
        VOIDED: '已作废',
        SOFT_BOUND: '暂时绑定',
        LOCKED: '已锁定',
        EXPIRED: '已过期',
      }) as Record<string, string>
    )[value] || value
  const person = people.get(selected)
  const children = new Map<string, Person[]>()
  for (const p of data.rows)
    if (p.issuer) {
      const list = children.get(p.issuer) || []
      list.push(p)
      children.set(p.issuer, list)
    }
  const issuers = data.rows.filter((p) => p.inviteIssuerEnabled || children.has(p.id))
  const path = (p: Person) => (p.cycle ? '循环待核实' : p.path.map(name).concat(p.name).join(' › '))
  const jump = (p: Person) => (
    <button
      className="audit-link"
      onClick={() => {
        select(p.id)
        edit(null)
        window.requestAnimationFrame(() => document.querySelector('.audit-edit')?.scrollIntoView({ block: 'center' }))
      }}
    >
      {p.name} ↗
    </button>
  )
  const rows = data.rows.filter(
    (p) =>
      (p.accountLayer === 'personal_user' || p.link || p.ref || p.profile || p.inviteIssuerEnabled) &&
      (!issuer || p.path.includes(issuer)) &&
      (!batch || p.batch === batch) &&
      match(q, p.id, p.name, p.phoneMasked, p.code, p.inviter, p.note, p.link?.studentNote, p.dealer, p.channel) &&
      (!filter ||
        (
          {
            paid: p.paidFen > 0,
            free: !p.paidFen,
            issuer: p.inviteIssuerEnabled,
            noRef: !p.ref,
            problem: p.problems.length,
            expired: p.accessExpiresAt && Date.parse(p.accessExpiresAt) <= Date.now(),
            disabled: p.status === 'disabled',
          } as Record<string, unknown>
        )[filter]),
  )
  const totals = (list: Person[]) => {
    const paid = list.filter((p) => p.paidFen > 0).length
    return [
      list.length,
      paid,
      list.length ? `${((paid * 100) / list.length).toFixed(1)}%` : '—',
      yuan(list.reduce((n, p) => n + p.paidFen, 0) / 100),
      yuan(list.reduce((n, p) => n + p.spent, 0)),
    ]
  }
  function begin(action: string, targetId: string, version: string) {
    edit({ action, targetId, version })
    write(action === 'note' ? version : '')
    fail('')
  }
  async function save() {
    if (!editing || busy) return
    lock(true)
    try {
      const response = await apiFetch('/api/admin/accounts/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...editing, reason }),
      })
      if (!response.ok) throw new Error(await readApiErrorMessage(response, '保存失败，请刷新核对'))
      reload()
    } catch (e) {
      fail(e instanceof Error ? e.message : '保存失败')
    } finally {
      lock(false)
    }
  }
  const titles = [
    '姓名',
    '账号 ID',
    '直属发码人',
    '邀请路径',
    '团队上级',
    '邀请码',
    '批次',
    '分销归属',
    '实付（元）',
    '模型消费（元）',
    '内部备注',
  ]
  const record = (p: Person) => [
    p.name,
    p.id,
    p.inviter,
    path(p),
    p.manager,
    p.code,
    p.batch,
    p.dealer,
    p.paidFen / 100,
    p.spent,
    p.note,
  ]
  const metrics = ['人数', '付费人数', '转化率', '累计实付', '模型消费']
  const branch = (p: Person, seen: string[]): ReactNode => (
    <details key={p.id}>
      <summary>
        {p.name} · 直接邀请 {children.get(p.id)?.length || 0} 人
      </summary>
      {jump(p)}
      {children
        .get(p.id)
        ?.filter((c) => !seen.includes(c.id))
        .map((c) => branch(c, [...seen, c.id]))}
    </details>
  )
  const summary = totals(rows)
  const commission = (id: string, code: string) =>
    yuan(
      data.commissions.filter((c) => c.dealerUserId === id && c.status === code).reduce((n, c) => n + c.amountCny, 0),
    )
  const refunds = data.orders
    .filter((o) => o.provider !== 'mock')
    .flatMap((o) => o.refunds)
    .reduce((n, r) => n + r.amountFen, 0)
  const countActive = (list: Person[]) =>
    list.filter(
      (p) =>
        p.status === 'active' &&
        p.accessUnlockedAt &&
        (!p.accessExpiresAt || Date.parse(p.accessExpiresAt) > Date.now()),
    ).length
  return (
    <>
      <h2>渠道与邀请管理</h2>
      <p>邀请路径按核销记录展示，不授予团队权限。实付取用户已结算的非模拟订单，分成以佣金流水为准。</p>
      <p>
        全站累计　准入核销 {data.rows.filter((p) => p.link).length} 人　历史未分批{' '}
        {data.rows.filter((p) => p.link && !p.link.batchId).length} 人　允许发码{' '}
        {data.rows.filter((p) => p.inviteIssuerEnabled).length} 人　成功退款 {yuan(refunds / 100)}　佣金流水{' '}
        {data.commissions.length} 笔
      </p>
      <div className="audit-tabs">
        {['人员关系', '邀请树', '渠道汇总', '邀请码与批次', '订单分成', '变更记录'].map((t) => (
          <button
            key={t}
            disabled={busy}
            aria-pressed={tab === t}
            onClick={() => {
              show(t)
              edit(null)
              search('')
              select('')
              setFilter('')
              setIssuer('')
              setBatch('')
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {editing && (
        <div className="audit-edit">
          <label>
            {editing.action === 'batch'
              ? `为固定码 ${data.codes.find((c) => c.id === editing.targetId)?.code} 开启新批次。批次名称也会更新固定码标签，历史学员、有效期和额度保持不变。`
              : `${name(editing.targetId)} 的平台内部备注，仅最高管理员可见`}
            <input
              className="fos-input"
              maxLength={120}
              value={reason}
              placeholder={editing.action === 'note' ? '内部备注' : '新批次名称'}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <button className="fos-btn fos-btn-primary" disabled={busy || !reason.trim()} onClick={() => void save()}>
            确认保存
          </button>
          <button disabled={busy} className="fos-btn" onClick={() => edit(null)}>
            取消
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
      {person && (
        <article className="audit-edit">
          <div className="audit-tabs">
            <b>
              {person.name} · {person.phoneMasked || '未留手机'}
            </b>
            <button disabled={busy} onClick={() => begin('note', person.id, person.note)}>
              内部备注
            </button>
            <button onClick={() => select('')}>关闭详情</button>
          </div>
          <p>
            {person.id} · 注册于 {localTime(person.createdAt)} ·{' '}
            {person.status === 'active' ? '启用' : person.status === 'disabled' ? '停用' : '已删除'} ·{' '}
            {person.inviteIssuerEnabled ? '允许发码' : '未开白'}
          </p>
          <p>
            准入到期　{person.accessExpiresAt ? localTime(person.accessExpiresAt) : '未设置'}　累计赠送及兑换{' '}
            {person.gifts} 分　可用 {Number((person.balance * 100).toFixed(4))} 分
          </p>
          <p>
            邀请路径　{path(person)}　团队上级 {person.manager}
          </p>
          <p>
            核销　{person.code || '无记录'} {person.batch} {person.link && localTime(person.link.redeemedAt)}　赠送{' '}
            {person.link?.bonusPoints || 0} 分
          </p>
          <p>
            直接邀请　
            {children
              .get(person.id)
              ?.map(jump)
              .map((b, i) => <span key={i}>{b}　</span>) || '暂无'}
          </p>
          <p>
            推荐人 {person.referrer}　分销商 {person.dealer}　{person.ref ? status(person.ref.status) : '未绑定分成'}
            　本人分销档案 {person.profile?.level || '无'}　上级机构 {person.parentDealer}
          </p>
          <p>
            本人佣金　冻结 {commission(person.id, 'FROZEN')}　可结算 {commission(person.id, 'AVAILABLE')}　风控暂缓{' '}
            {commission(person.id, 'RISK_HOLD')}
          </p>
          <p>
            实付 {yuan(person.paidFen / 100)}　模型消费 {yuan(person.spent)}　内部备注 {person.note || '—'}
          </p>
          <p>{person.problems.join(' · ')}</p>
        </article>
      )}
      {tab !== '变更记录' && (
        <div className="audit-tools">
          <input
            className="fos-input"
            placeholder={
              tab === '订单分成'
                ? '订单号、买家或收款人'
                : tab === '邀请码与批次'
                  ? '固定码、发码人或批次'
                  : '姓名、ID、手机号片段或渠道'
            }
            aria-label="搜索当前板块"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {tab === '人员关系' && (
            <>
              <select
                className="fos-input"
                aria-label="邀请渠道"
                value={issuer}
                onChange={(e) => setIssuer(e.target.value)}
              >
                <option value="">全部邀请渠道</option>
                {issuers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} 的下级
                  </option>
                ))}
              </select>
              <select
                aria-label="核销批次"
                className="fos-input"
                value={batch}
                onChange={(e) => setBatch(e.target.value)}
              >
                <option value="">全部批次</option>
                {[...new Set(data.rows.map((p) => p.batch).filter(Boolean))].map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
              <select
                className="fos-input"
                aria-label="人员筛选"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                {Object.entries({
                  '': '全部人员',
                  paid: '已付费',
                  free: '未付费',
                  issuer: '允许发码',
                  noRef: '无推广归因',
                  problem: '关系待核实',
                  expired: '准入已到期',
                  disabled: '已停用',
                }).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button className="fos-btn" onClick={() => download('邀请人员', [titles, ...rows.map(record)])}>
                导出人员 CSV
              </button>
            </>
          )}
        </div>
      )}
      {tab === '人员关系' && (
        <>
          <strong>{metrics.map((m, i) => `${m} ${summary[i]}`).join('　')}</strong>
          <Grid
            key={q + filter + issuer + batch}
            titles={[
              '用户',
              '直属发码人',
              '上游渠道',
              '团队上级',
              '邀请码 / 批次',
              '分销商',
              '实付',
              '模型消费',
              '内部备注',
              '核查',
            ]}
            rows={rows.map((p) => [
              jump(p),
              p.inviter,
              p.channel,
              p.manager,
              `${p.code} ${p.batch}`,
              p.dealer,
              yuan(p.paidFen / 100),
              yuan(p.spent),
              p.note,
              p.problems.join('、'),
            ])}
          />
        </>
      )}
      {tab === '邀请树' && (
        <div className="audit-tree">
          {(q ? rows : rows.filter((p) => !p.issuer || !people.has(p.issuer) || p.cycle)).map((p) =>
            branch(p, [p.id]),
          )}
        </div>
      )}
      {tab === '渠道汇总' && (
        <>
          <p>各行包含该发码人的全部下级，同一学员会出现在不同层级，请勿跨行相加。</p>
          <Grid
            key={q}
            titles={['发码人', '发码权限', '直接', '间接', '有效准入', ...metrics, '本人冻结佣金', '本人可结算佣金']}
            rows={issuers
              .filter((p) => match(q, p.name, p.id, p.phoneMasked))
              .map((p) => {
                const list = data.rows.filter((r) => !r.cycle && r.path.includes(p.id))
                const direct = list.filter((r) => r.issuer === p.id).length
                return [
                  jump(p),
                  p.inviteIssuerEnabled ? '已开通' : '已关闭',
                  direct,
                  list.length - direct,
                  countActive(list),
                  ...totals(list),
                  commission(p.id, 'FROZEN'),
                  commission(p.id, 'AVAILABLE'),
                ]
              })}
          />
        </>
      )}
      {tab === '邀请码与批次' && (
        <Grid
          key={q}
          titles={['邀请码', '发码人', '固定码所有人', '批次', '状态', ...metrics, '操作']}
          rows={data.codes.flatMap((c) => {
            const batches = data.batches.filter((b) => b.codeId === c.id),
              members = data.rows.filter((p) => p.link?.codeId === c.id)
            const list: (Report['batches'][number] | null)[] = [...batches]
            if (!batches.length || members.some((p) => !p.link?.batchId)) list.push(null)
            return list
              .filter((b) => match(q, c.code, name(c.issuerUserId), b?.label, c.label, b?.id, !b ? '历史未分批' : ''))
              .map((b) => [
                c.code,
                name(c.issuerUserId),
                c.fixedOwnerUserId ? name(c.fixedOwnerUserId) : '—',
                b ? `#${b.id} ${b.label || ''}` : members.length ? '历史未分批' : '暂无核销',
                c.status === 'active'
                  ? c.expiresAt && Date.parse(c.expiresAt) <= Date.now()
                    ? '过期'
                    : '启用'
                  : c.status === 'redeemed'
                    ? '已核销'
                    : '停用',
                ...totals(members.filter((p) => p.link?.batchId === (b?.id ?? null))),
                c.fixedOwnerUserId && b === list[0] ? (
                  <button
                    className="audit-link"
                    disabled={
                      busy || c.status !== 'active' || !!(c.expiresAt && Date.parse(c.expiresAt) <= Date.now())
                    }
                    onClick={() => {
                      begin('batch', c.id, c.updatedAt)
                      window.requestAnimationFrame(() =>
                        document.querySelector<HTMLInputElement>('.audit-edit input')?.focus(),
                      )
                    }}
                  >
                    开启新批次
                  </button>
                ) : (
                  '—'
                ),
              ])
          })}
        />
      )}
      {tab === '订单分成' && (
        <>
          <p>已结算或已退款的订单。无流水不推算佣金，退款冲销单列负数。</p>
          <Grid
            key={q}
            titles={[
              '订单',
              '买家',
              '商品',
              '下单推广码',
              '订单状态',
              '订单金额',
              '已退款',
              '收款人',
              '层级',
              '计提基数',
              '比例',
              '佣金变动',
              '流水状态',
            ]}
            rows={data.orders.flatMap((o) => {
              const entries = data.commissions.filter((c) => c.orderId === o.id)
              if (!match(q, o.orderNo, name(o.actorId), ...entries.map((c) => c.recipient))) return []
              return (entries.length ? entries : [null]).map((c, i) => [
                o.orderNo,
                name(o.actorId),
                o.planCode,
                o.referralCodeSnapshot || '—',
                o.provider === 'mock' ? '模拟' : o.status === 'settled' ? '已结算' : '已退款',
                i ? '—' : yuan(o.payableFen / 100),
                i ? '—' : yuan(o.refunds.reduce((s, r) => s + r.amountFen, 0) / 100),
                c?.recipient || '无佣金流水',
                c?.tier,
                c && yuan(c.basisFen / 100),
                c && `${c.rateBps / 100}%`,
                c && yuan(c.amountCny),
                c && status(c.status),
              ])
            })}
          />
        </>
      )}
      {tab === '变更记录' && (
        <Grid
          titles={['北京时间', '对象', '变更', '操作人 / 原推荐人', '结果 / 新推荐人', '说明']}
          rows={[
            ...data.operations.map((r) => [
              localTime(r.createdAt),
              r.targetType === 'user' ? name(r.targetId) : data.codes.find((c) => c.id === r.targetId)?.code,
              r.action === 'batch'
                ? '开启新批次'
                : r.action === 'note'
                  ? '内部备注'
                  : r.action === 'invite_issuer_grant'
                    ? '开通发码'
                    : '关闭发码',
              name(r.operatorUserId),
              r.reason,
              '',
            ]),
            ...data.changes.map((r) => [
              localTime(r.createdAt),
              name(r.referredUserId),
              r.action,
              name(r.fromReferrerUserId),
              name(r.toReferrerUserId),
              r.reason,
            ]),
          ]}
        />
      )}
    </>
  )
}
export function ChannelPanel({ finance = false }: { finance?: boolean }) {
  const [data, set] = useState<Finance | Report | null>(null),
    [error, fail] = useState(''),
    [version, refresh] = useState(0)
  useEffect(() => {
    let live = true
    set(null)
    fail('')
    void apiFetch(`/api/admin/accounts/channels?view=${finance ? 'finance' : 'people'}`, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(await readApiErrorMessage(r, '无法读取数据'))
        const body = await r.json()
        if (live) set(body)
      })
      .catch(() => {
        if (live) fail('加载失败，请刷新重试')
      })
    return () => {
      live = false
    }
  }, [finance, version])
  return (
    <section className="nori-admin-panel audit-panel">
      <button className="fos-btn audit-refresh" onClick={() => refresh((v) => v + 1)}>
        刷新
      </button>
      {data ? (
        'adjustments' in data ? (
          <FinancePanel data={data} />
        ) : (
          <Channels data={data} reload={() => refresh((v) => v + 1)} />
        )
      ) : (
        error || '正在加载…'
      )}
    </section>
  )
}
