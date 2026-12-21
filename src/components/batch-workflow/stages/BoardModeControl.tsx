'use client'
import { useMemo, useState } from 'react'
import { activeRewrite } from '@/lib/batch-workflow/stage-integrity'
import { repairCandidates } from '@/lib/batch-workflow/board-repair'
import { boardSource, fitTime, groupedConflict, modeFor, modes } from '@/lib/batch-workflow/board-source'
import { ClipStrategy } from './ClipStrategy'
import type { BatchItemDTO, StoryboardMode, StoryboardStageParams } from '@/lib/batch-workflow/types'

export function BoardModeControl({
  item,
  params,
  update,
  shots,
  mode,
  options,
  min,
  max,
  modelMax,
  setCap,
  disabled,
  save,
  reviewed,
  hasDraft,
  issues,
}: {
  item: BatchItemDTO
  params?: StoryboardStageParams
  update?: (patch:Partial<StoryboardStageParams>)=>Promise<void>
  shots?: number[]
  mode?: StoryboardMode
  options?: number[]
  min: number
  max: number
  modelMax?: number
  setCap?: (cap: number) => Promise<void>
  disabled: boolean
  save?: (mode: StoryboardMode) => Promise<void>
  reviewed: boolean
  hasDraft: boolean
  issues: number
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const src = useMemo(() => boardSource(item), [item])
  const rewrite = activeRewrite(item)
  const failure = item.stageOutputs.packageFailures?.storyboard ??
    (item.stageStates?.storyboard?.status === 'failed' ? item.stageOutputs.packageReports?.storyboard : undefined)
  const saved = new Set(failure?.segments?.map((s) => s.index))
  const missing = Array.from({ length: failure?.segmentCount || 0 }, (_, i) => i + 1).filter((n) => !saved.has(n))
  const current = modeFor(item, mode, src)
  const lengths =
    rewrite?.scenes?.map((s) => Math.max(2, s.durationSec || 5)) ??
    src?.beats?.map((b) => Number((Number(b.endSec) - Number(b.startSec)).toFixed(3))) ??
    []
  const allowed = options?.length
    ? options.filter((x) => x >= min && x <= max)
    : Array.from({ length: Math.max(0, Math.floor(max) - Math.ceil(min) + 1) }, (_, i) => i + Math.ceil(min))
  const groups = !rewrite && src?.beats?.some((b) => b.cuts?.length) ? src.beats : []
  const conflict = !rewrite && groupedConflict(src, Math.max(0, ...allowed))
  const required = Math.ceil(Math.max(0, ...lengths))
  const proposal = options?.length
    ? options.filter((x) => x >= required && x <= (modelMax ?? max)).sort((a, b) => a - b)[0]
    : required <= (modelMax ?? max)
      ? required
      : undefined
  const tooLong = lengths.findIndex((d) => d > max)
  const changes: string[] = []
  const total = lengths.reduce((n, d, i) => {
    if (!Number.isFinite(d) || d <= 0 || !allowed.length) return n
    const valid = groups.length ? allowed.filter((x) => x >= d) : allowed
    if (!valid.length) return n
    const picked = fitTime(d, valid)
    if (picked !== d) changes.push(`第 ${i + 1} 镜 ${d} → ${picked} 秒`)
    return n + picked
  }, 0)
  const timed = !rewrite && !!src?.beats?.length && src.beats.every((b) => b.explicitTiming)
  return (
    <section className="wf-board-mode" aria-label="分镜编排">
      {failure?.failure && hasDraft && (
        <div className="wf-board-warning" role="alert">
          <strong>上次分镜生成失败，当前显示的是保留的稿件。</strong>
          <p>
            {failure.failure} {failure.segmentCount ? `已保存 ${saved.size}/${failure.segmentCount} 段。` : ''}
            {missing.length ? `未通过第 ${missing.join('、')} 段。` : ''}
          </p>
          {repairCandidates(failure, item) && <p>可在上方「免费修复分镜」中选择「免费重新合并」，无需重新生成。</p>}
        </div>
      )}
      <div className="wf-board-mode-row">
        <strong>下次生成</strong>
        <div role="group" aria-label="编排模式">
          {(Object.keys(modes) as StoryboardMode[]).map((m) => (
            <button
              type="button"
              key={m}
              disabled={disabled || pending || !save}
              aria-pressed={current === m}
              onClick={async () => {
                if (!save || m === current || pending) return
                setPending(true)
                setError(false)
                try {
                  await save(m)
                } catch {
                  setError(true)
                } finally {
                  setPending(false)
                }
              }}
            >
              {modes[m]}
            </button>
          ))}
        </div>
      </div>
      <p>
        {current === 'strict'
          ? '按来源顺序逐条成镜，保留原稿景别、运镜和对白。'
          : current === 'director'
            ? '保留剧情与对白，可调整景别、动作和节奏。'
            : '保留剧情与对白，允许重组、拆分和合并镜头。'}
        {timed ? ` 原稿 ${lengths.length} 镜 · ${src?.estimatedDurationSec} 秒。` : ''}
      </p>
      {update && <ClipStrategy key={`${item.id}-${params?.boardTargetSec}-${current}`} mode={current} params={params ?? {}}
        allowed={allowed} disabled={disabled || pending} save={update} shots={shots}
        script={rewrite?.estimatedDurationSec || src?.estimatedDurationSec || lengths.reduce((n,x)=>n+x,0)} />}
      {groups.length > 0 && (
        <details className="wf-group-preview">
          <summary>
            免费预览 · {groups.length} 个镜组 · {groups.reduce((n, b) => n + (b.cuts?.length || 0), 0)} 个小镜头 ·{' '}
            {src?.estimatedDurationSec} 秒
          </summary>
          <p>以下为原稿，时间码按全片计算。跨镜续音只播放一次。</p>
          {groups.map((b) => (
            <details key={b.beatIndex}>
              <summary>
                {b.sceneHeading} · {Number(b.endSec) - Number(b.startSec)} 秒 · {b.cuts?.length} 镜
              </summary>
              {b.cuts?.map((c) => (
                <p key={c.id}>
                  <strong>
                    {c.id}　{c.start}–{c.end} 秒　{c.carry ? '承接上镜原声' : c.line || '无台词'}
                  </strong>
                  <br />
                  {c.action}
                </p>
              ))}
            </details>
          ))}
        </details>
      )}
      {conflict ? (
        <div className="wf-board-warning">
          <p>{conflict}</p>
          {groups.length > 0 && proposal && setCap && (
            <button
              className="wf-btn wf-btn-subtle wf-btn-xs"
              type="button"
              disabled={disabled || pending}
              onClick={async () => {
                setPending(true)
                setError(false)
                try {
                  await setCap(proposal)
                } catch {
                  setError(true)
                } finally {
                  setPending(false)
                }
              }}
            >
              将单镜上限设为 {proposal} 秒（仅保存设置）
            </button>
          )}
        </div>
      ) : current === 'strict' && (tooLong >= 0 || !allowed.length) ? (
        <p className="wf-board-warning">
          {tooLong >= 0 ? `第 ${tooLong + 1} 条超过 ${max} 秒上限` : '没有可用时长'}
          ，请调整单镜上限、模型或改用导演优化。
        </p>
      ) : (
        current === 'strict' &&
        timed &&
        changes.length > 0 && (
          <p className="wf-board-warning">
            模型时长限制 · {changes.slice(0, 3).join('，')}
            {changes.length > 3 ? ` 等 ${changes.length} 处` : ''}，预计共 {total} 秒。可调整模型或编排模式。
          </p>
        )
      )}
      {error && <p role="alert">设置未保存，请重试。</p>}
      {hasDraft && (
        <p>
          当前稿 · {lengths.length ? '已载入 ' + lengths.length + ' 条来源' : '缺少来源，未核对覆盖'} ·{' '}
          {issues ? `${issues} 项待核对` : '自动检查未见提示'} ·{' '}
          {reviewed ? '已有独立复核记录' : '当前稿未经独立复核'}
        </p>
      )}
    </section>
  )
}
