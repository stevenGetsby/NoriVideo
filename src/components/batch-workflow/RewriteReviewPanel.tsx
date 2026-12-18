'use client'

import { useMemo, useState } from 'react'
import { compareDialogue, reviewKey, sourceText } from '@/lib/batch-workflow/rewrite-review'
import type { RevisionEdit } from '@/lib/batch-workflow/revision-fields'
import type { BatchItemDTO, RewrittenScriptArtifact } from '@/lib/batch-workflow/types'
import { currentWarnings, estimatedCharge, type RevisionRequest } from '@/lib/batch-workflow/rewrite-revision'
import { RevisionControl, RewriteHistoryPanel } from './RewriteRevisionControl'
import { confirmAction } from '@/lib/ui/feedback'

function rate(group: { matched: number; total: number }) {
  return group.total ? `${(100 * group.matched / group.total).toFixed(1)}%` : '暂无数据'
}

export function RewriteReviewPanel({ item, saved, disabled, canReview, onReview, onApply, onRevise }: {
  item: BatchItemDTO
  saved: RewrittenScriptArtifact
  disabled: boolean
  canReview: boolean
  onReview: (key: string) => Promise<void>
  onRevise: (key:string, request:RevisionRequest) => Promise<void>
  onApply: (edits: RevisionEdit[]) => void
}) {
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<number[]>([])
  const source = sourceText(item)
  const input = useMemo(() => reviewKey(source, saved), [source, saved])
  const diff = useMemo(() => compareDialogue(source, saved.scenes), [source, saved])
  const { scenes:warnings, outline } = useMemo(() => currentWarnings(item, saved), [item, saved])
  const attention = diff.rows.filter(row => row.flagged || row.duplicate)
  const record = item.stageOutputs.rewriteReview
  const report = record?.input === input ? record : null
  const unresolved = report?.checks.filter(check => check.result !== 'pass').length || 0
  const run = async () => {
    setBusy(true)
    try {
      if (await confirmAction({ title: '复核已保存的全稿？', message: `将原稿、当前剧本和必读资料发给本步模型，按用量计费。仅更新复核报告，剧本原文不变。${estimatedCharge(item,1)}`, confirmLabel: '确认付费复核' })) {
        setSelected([])
        await onReview(input)
      }
    } catch { /* The stage runner displays submission errors. */ }
    finally { setBusy(false) }
  }
  return <details className="wf-rewrite-review wf-engine-summary">
    <summary>已保存稿 · 对白核对　{diff.available ? `剧情重合 ${rate(diff.story)} · ${attention.length} 场待看` : '原文不足'}
      {warnings.length > 0 && `　连续性与节奏 · ${warnings.length} 条提示`}
      {report ? `　模型复核 · ${unresolved} 项待核对${report.issues.length ? ' · 有提示' : ''}` : record ? '　稿件已变更' : ''}</summary>
    <p>连续相同至少 10 字计入重合，按行去除标点、说话人和括号提示。剧情对白至少 20 字且重合达 60% 时标记。商品口播按关键词估算，结果仅供人工核对。</p>
    {diff.available && <p>剧情对白 {diff.story.matched} / {diff.story.total} 字　疑似口播 {diff.sales.matched} / {diff.sales.total} 字（{rate(diff.sales)}）</p>}
    {attention.length > 0 && <details><summary>查看逐场片段（{attention.length}）</summary>
      {attention.map(row => <p key={row.scene}>第 {row.scene} 场　{row.flagged && `剧情重合 ${rate(row)}　${row.sample}`} {row.duplicate > 0 && `与第 ${row.duplicate} 场重复　${row.repeated}`}</p>)}
    </details>}
    <RewriteHistoryPanel item={item} saved={saved} />
    {outline.map((line,i)=><p key={i}>{line}</p>)}
    {warnings.length > 0 && <details><summary>连续性与节奏（{warnings.length}）</summary>
      <p>按原文线索提示，可能误判。语速按对白字数和整场时长估算，超过每秒 5.5 字时提醒。</p>
      {warnings.map((w, i) => <p key={i}>第 {w.scenes.join('、')} 场　{w.message}</p>)}
    </details>}
    {canReview && <div className="wf-review-action"><button className="wf-btn" type="button" disabled={disabled || busy || !source} onClick={run}>全稿复核 · 按量计费</button>
      <span>{disabled ? '请先保存编辑并等待本步结束' : '单独检查全稿，保留原文和创作记录'}</span></div>}
    {report && <>
      <p>本次为成稿后的单次模型复核，不能证明创作时逐道执行过审核。{report.modelKey}</p>
      {report.issues.map((issue, i) => <p key={i}>{issue}</p>)}
      {report.checks.length > 0 && <details><summary>复核证据（{report.checks.length}）</summary>
        {report.checks.map(c => <p key={c.rule}><b>{c.rule} · {{ pass: '模型通过', issue: '有问题', unknown: '证据不足' }[c.result]}</b>　{c.scenes.length ? `第 ${c.scenes.join('、')} 场　` : ''}{c.evidence}</p>)}
      </details>}
      {canReview && <RevisionControl key={item.stageOutputs.rewriteRevision?.createdAt || 'new'} item={item} report={report} disabled={busy || disabled} onRevise={r=>onRevise(input,r)} onApply={onApply} />}
      {!!report.edits.length && <p>以下是首次复核给出的单条建议，未经过定向复查。</p>}
      {report.edits.map((edit, i) => <details key={i}><summary>第 {edit.scene} 场 · {edit.field === 'dialogue' ? '对白' : '动作'}　{edit.reason}</summary>
        <p>原文　{edit.before}</p><p>建议　{edit.after}</p>
        <label><input className="wf-agent-check" type="checkbox" disabled={disabled} checked={selected.includes(i)} onChange={e => setSelected(e.target.checked ? [...selected, i] : selected.filter(n => n !== i))} /> 选用这条建议</label>
      </details>)}
      {!!report.edits.length && <div className="wf-review-action"><button type="button" className="wf-btn" disabled={disabled || !selected.length} onClick={() => {
        onApply(report.edits.filter((_, i) => selected.includes(i)))
        setSelected([])
      }}>写入草稿（{selected.length}）</button><span>仅修改选中字段，保存前请检查</span></div>}
      <details><summary>复核资料与原始返回</summary><pre className="whitespace-pre-wrap break-all">{report.paths.join('\n')}<br />{report.raw}</pre></details>
    </>}
  </details>
}
