'use client'
import { useMemo, useState } from 'react'
import type { BatchItemDTO, RewrittenScriptArtifact } from '@/lib/batch-workflow/types'
import { estimatedCharge, revisionView, unfinishedRules, type RevisionRequest } from '@/lib/batch-workflow/rewrite-revision'
import type { RewriteReview } from '@/lib/batch-workflow/rewrite-review'
import { fieldLabels, defaults, type RevisionEdit, type RevisionField } from '@/lib/batch-workflow/revision-fields'
import { RevisionReport } from './RevisionReport'
import { confirmAction } from '@/lib/ui/feedback'

export function RevisionControl({ item, report, disabled, onRevise, onApply }: {
  item: BatchItemDTO
  report: RewriteReview
  disabled: boolean
  onRevise: (request: RevisionRequest) => Promise<void>
  onApply: (edits: RevisionEdit[]) => void
}) {
  const [selected,setSelected] = useState<string[]>(()=>report.checks.filter(c=>c.result==='issue' && c.scenes.length).map(c=>c.rule).slice(0,12))
  const [busy,setBusy] = useState(false)
  const findings = report.checks.filter(c => c.result === 'issue' && c.scenes.length)
  const [fields,setFields]=useState<RevisionField[]>(defaults)
  const [permissions,setPermissions]=useState(false)
  const result=useMemo(()=>revisionView(item),[item])
  const pending=result ? unfinishedRules(result) : []
  if (!findings.length) return null
  const quote = estimatedCharge(item,2)
  async function request(mode:'new'|'continue'|'check'='new') {
    const recheck=mode==='check'
    const rules=mode==='new'?selected:recheck?result?.rules:pending
    if (busy || disabled || !rules?.length || (!recheck && !fields.length)) return
    const scenes=[...new Set(findings.filter(c=>rules.includes(c.rule)).flatMap(c=>c.scenes))].sort((a,b)=>a-b)
    const opts:RevisionRequest={review:report.createdAt,rules,limit:2}
    if (mode!=='new') opts.continueFrom=result!.createdAt
    if (recheck) opts.recheck=true
    else if (fields!==defaults) opts.fields=fields
    const scope=`仅限第 ${scenes.join('、')} 场。允许调整${fields.map(k=>fieldLabels[k]).join('、')}。${fields.includes('voiceTone')?'声线调整会影响人物在全稿中的表现。':''}`
    const message=recheck ? `将上次全部 ${result?.proposals?.length} 处提案放回全稿复查，不生成新修改。一次付费请求。${estimatedCharge(item,1)}` :
      `${mode==='continue'?`保留 ${result?.edits.length} 处已通过修改，继续处理 ${rules.length} 项问题。`:''}${scope}最多两次付费请求。${quote}`
    setBusy(true)
    try {
      if (!await confirmAction({title:recheck?'重新复查提案？':'按所选问题定向修订？',message:message+'失败时已用请求仍计费，原稿不会自动替换。',confirmLabel:recheck?'确认付费复查':'确认付费修订'})) return
      await onRevise(opts)
      setSelected([])
      setFields(defaults)
    } catch { /* Submission errors are displayed by the existing stage runner. */ }
    finally { setBusy(false) }
  }
  return <details open={!!result}>
    <summary>根据审核意见定向修订 · {findings.length} 项可选</summary>
    {result && <RevisionReport result={result} onApply={onApply} disabled={busy || disabled}/>}
    <details onToggle={e=>setPermissions(e.currentTarget.open)}><summary>允许修改 · {fields.map(k=>fieldLabels[k]).join('、') || '请选择字段'}</summary>
      {permissions && <div className="wf-review-action">{(Object.keys(fieldLabels) as RevisionField[]).map(k=><label key={k}>
        <input type="checkbox" className="wf-agent-check" checked={fields.includes(k)} disabled={busy || disabled}
          onChange={()=>setFields(prev=>prev.includes(k)?prev.filter(f=>f!==k):[...prev,k])}/> {fieldLabels[k]}</label>)}</div>}
      <p>仅本次修订有效。人物声线跨场生效，时长限每场 2 至 180 秒。商品事实及口播继续受保护。</p>
    </details>
    {!!result?.proposals?.length && <div className="wf-review-action">
      {!!pending.length && <button className="wf-btn" type="button" disabled={disabled || busy || !fields.length || result.edits.length>=24} onClick={()=>void request('continue')}>继续修订未解决问题（{pending.length}）</button>}
      <button className="wf-btn" type="button" disabled={disabled || busy} onClick={()=>void request('check')}>重新复查全部提案</button><span>按量计费，提交前确认</span>
    </div>}
    <details open={!result}><summary>从已保存稿另选问题修订</summary>
      <p>仅处理勾选问题涉及的场次。修改写入草稿后仍需确认保存。</p>
      {findings.map(c=><label className="block py-1" key={c.rule}>
        <input type="checkbox" className="wf-agent-check" disabled={disabled || busy} checked={selected.includes(c.rule)} onChange={e=>setSelected(e.target.checked ? [...selected,c.rule] : selected.filter(r=>r!==c.rule))} />
        <b> {c.rule}</b>　第 {c.scenes.join('、')} 场
        <span className="block break-words pl-5">{c.evidence}</span>
      </label>)}
      <div className="wf-review-action"><button className="wf-btn" type="button" disabled={disabled || busy || !selected.length || !fields.length} onClick={()=>void request()}>定向修订与复查（{selected.length}）</button><span>最多 2 次请求 · 按量计费</span></div>
      <p>{quote}</p>
    </details>
  </details>
}

function Changes({before, after}: {before:RewrittenScriptArtifact; after:RewrittenScriptArtifact}) {
  const fields = ['dialogue','visualAction','highlightNote','voiceover','onscreenText','durationSec','beat','location'] as const
  const rows = new Map(after.scenes.map(s=>[s.sceneIndex,s]))
  const changes = before.scenes.flatMap(s=>{
    const next = rows.get(s.sceneIndex)
    rows.delete(s.sceneIndex)
    if (!next) return [<p key={s.sceneIndex}>第 {s.sceneIndex} 场已删除</p>]
    return fields.flatMap(k=>s[k]===next[k]?[]:[<p key={`${s.sceneIndex}/${k}`}><b>第 {s.sceneIndex} 场 · {fieldLabels[k]}</b><br/>原文　{s[k] || '无'}<br/>当前　{next[k] || '无'}</p>])
  })
  for (const c of before.characters || []) {
    const next=after.characters?.find(n=>n.name===c.name)
    if (next && c.voiceTone!==next.voiceTone) changes.push(<p key={`voice/${c.name}`}><b>{c.name} · 声线</b><br/>原文　{c.voiceTone}<br/>当前　{next.voiceTone}</p>)
  }
  return <>{changes}{[...rows.keys()].map(n=><p key={n}>新增第 {n} 场</p>)}{!changes.length && !rows.size && <p>所比分场字段未变化，全文请展开旧稿核对。</p>}</>
}

export function RewriteHistoryPanel({ item, saved }: { item: BatchItemDTO; saved: RewrittenScriptArtifact }) {
  const history = item.stageOutputs.rewriteHistory
  const [selected,setSelected] = useState<number>()
  const entry = history?.find(h=>h.revision===selected) || history?.at(-1)
  const view=useMemo(()=>entry && revisionView(item,entry),[item,entry])
  if (!entry || !history) return null
  const script = entry.script || history.find(h=>h.revision===entry.scriptRevision)?.script
  return <details>
    <summary>历史稿件与审核记录（{history.length}）</summary>
    <label>查看版本　<select className="wf-select max-w-full" value={entry.revision} onChange={e=>setSelected(Number(e.target.value))}>
      {[...history].reverse().map(h=><option key={h.revision} value={h.revision}>#{h.revision} · {h.reason}前 · {new Date(h.archivedAt).toLocaleString('zh-CN')}</option>)}
    </select></label>
    {script && <div key={entry.revision}>
      <p>{script.title} · {script.scenes.length} 场 · {script.estimatedDurationSec} 秒</p>
      <details><summary>对照当前已保存稿（按场号）</summary><Changes before={script} after={saved} /></details>
      <details><summary>查看历史全文</summary><p>{script.fullScriptText}</p></details>
      {entry.review && <details><summary>当时的复核 · {entry.review.checks.length} 项</summary>
        {entry.review.checks.map(c=><p key={c.rule}>{c.rule}　{c.evidence}</p>)}
        <pre className="whitespace-pre-wrap break-all">{entry.review.raw}</pre>
      </details>}
      {entry.revisionResult && <details><summary>当时的修订与复查</summary>{view ? <RevisionReport result={view}/> : <pre className="whitespace-pre-wrap break-all">{entry.revisionResult.raw.join('\n\n')}</pre>}</details>}
      {(entry.outline || entry.gates) && <details><summary>总纲及分阶段审核</summary><pre className="whitespace-pre-wrap break-all">{entry.outline}{'\n'}{JSON.stringify(entry.gates,null,2)}</pre></details>}
    </div>}
  </details>
}
