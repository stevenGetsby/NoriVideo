'use client'
import { useState } from 'react'
import type { RevisionResult } from '@/lib/batch-workflow/rewrite-revision'
import { changeId, fieldName, type RevisionEdit } from '@/lib/batch-workflow/revision-fields'
import type { Verification } from '@/lib/batch-workflow/skill-verification'

function Evidence({row}:{row:Verification}) {
  return <p><b className={row.result==='fixed'?'is-ready':'is-pending'}>
    {{fixed:'模型判定已修复',issue:'仍有问题',unknown:'需人工核对'}[row.result]}</b>
    {row.origin && `　${row.origin}`}{row.quote && `　「${row.quote}」`}
    {row.warning && <span className="is-pending">　{row.warning}{row.scene ? `（模型标注第 ${row.scene} 场）` : ''}</span>}
    {row.finding && <><br/>{row.finding}</>}
  </p>
}

export function RevisionReport({result,disabled,onApply}:{result:RevisionResult;disabled?:boolean;onApply?:(edits:RevisionEdit[])=>void}) {
  const [chosen,setChosen]=useState<string[]>([])
  const proposals=result.proposals || result.edits
  const rows=result.verification
  const eligible=result.groups?.filter(g=>g.ready).flatMap(g=>g.keys) || []
  const selected=result.edits.filter(e=>chosen.includes(changeId(e)) && eligible.includes(changeId(e)))
  const all=!!eligible.length && eligible.every(key=>chosen.includes(key))
  const rules=rows.filter(r=>result.rules.includes(r.rule))
  const fields=rows.filter(r=>!result.rules.includes(r.rule))
  const warnings=rows.filter(r=>r.warning).length
  return <section className="wf-revision" aria-label="修订与复查报告">
    <div className="wf-revision-head"><b>修订与复查报告</b><span>{result.modelKey}　{result.calls} 次请求{result.costCny!=null && ` · ¥${result.costCny.toFixed(4)}`}</span></div>
    <div className="wf-revision-stats">
      <span>提出修改<b>{proposals.length} 处</b></span>
      <span>字段复查通过<b>{fields.filter(r=>r.result==='fixed').length} 处</b></span>
      <span>原问题已解决<b>{rules.filter(r=>r.result==='fixed').length} / {result.rules.length}</b></span>
      <span>证据待核对<b>{warnings} 条</b></span>
    </div>
    {result.issues.map((s,i)=><p key={i}>{s}</p>)}
    {!!rules.length && <details><summary>原问题复查 · {rules.filter(r=>r.result!=='fixed').length} 项待处理</summary>
      {rules.map(row=><div className="wf-revision-evidence" key={row.rule}><b>{row.rule}</b><Evidence row={row}/></div>)}
    </details>}
    {!!result.groups?.length && <>
      <p>同场、相邻同字段和已声明关联的修改一起采用。复查针对完整提案，单独选择后请核对上下文。</p>
      {result.groups.map(group=>{
        const edits=proposals.filter(e=>group.keys.includes(changeId(e)))
        const label=edits.map(e=>fieldName(e)).join('、')
        const checked=group.keys.every(k=>chosen.includes(k))
        return <div className="wf-revision-row" key={group.keys[0]}>
          {onApply && <input className="wf-agent-check" type="checkbox" disabled={disabled || !group.ready} aria-label={`选择${label}`} checked={checked}
            onChange={()=>setChosen(prev=>checked?prev.filter(k=>!group.keys.includes(k)):[...prev,...group.keys])}/>}
          <details><summary><span className={group.ready?'is-ready':'is-pending'}>{group.ready?'可选':'待核对'}</span>　{label}</summary>
            {edits.map(e=>{
              const row=fields.find(r=>r.rule===changeId(e))
              return <div className="wf-revision-evidence" key={changeId(e)}><b>{fieldName(e)}</b>　{e.reason}
                <p>原文　{e.before || '空'}</p><p>修订　{e.after}</p>
                {row && <Evidence row={row}/>}
              </div>
            })}
          </details>
        </div>
      })}
      {onApply && !!eligible.length && <div className="wf-review-action">
        <button type="button" className="wf-btn" disabled={disabled} onClick={()=>setChosen(all?[]:eligible)}>{all?'取消全选':'全选可用组'}</button>
        <button type="button" className="wf-btn wf-btn-primary" disabled={disabled || !selected.length} onClick={()=>{onApply(selected);setChosen([])}}>写入草稿（{selected.length}）</button>
        <span>保存前不会替换原稿</span>
      </div>}
    </>}
    {!result.groups?.length && proposals.map(e=><details key={changeId(e)}><summary>{fieldName(e)} · 尚未验收</summary><p>原文　{e.before}</p><p>提案　{e.after}</p><p>{e.reason}</p></details>)}
    <details><summary>修订与复查原始返回</summary><pre className="whitespace-pre-wrap break-all">{result.raw.join('\n\n')}</pre></details>
  </section>
}
