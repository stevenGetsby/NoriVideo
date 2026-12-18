'use client'
import { useMemo, useState } from 'react'
import { activeRewrite } from '@/lib/batch-workflow/stage-integrity'
import { boardSource, fitTime, modeFor, modes } from '@/lib/batch-workflow/board-source'
import type { BatchItemDTO, StoryboardMode } from '@/lib/batch-workflow/types'

export function BoardModeControl({
  item,
  mode,
  options,
  min,
  max,
  disabled,
  save,
  reviewed,
  hasDraft,
  issues,
}: {
  item: BatchItemDTO
  mode?: StoryboardMode
  options?: number[]
  min: number
  max: number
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
  const current = modeFor(item, mode, src)
  const lengths =
    rewrite?.scenes?.map((s) => Math.max(2, s.durationSec || 5)) ??
    src?.beats?.map((b) => Number((Number(b.endSec) - Number(b.startSec)).toFixed(3))) ??
    []
  const allowed = options?.length
    ? options.filter((x) => x >= min && x <= max)
    : Array.from({ length: Math.max(0, Math.floor(max) - Math.ceil(min) + 1) }, (_, i) => i + Math.ceil(min))
  const tooLong = lengths.findIndex((d) => d > max)
  const changes: string[] = []
  const total = lengths.reduce((n, d, i) => {
    if (!Number.isFinite(d) || d <= 0 || !allowed.length) return n
    const picked = fitTime(d, allowed)
    if (picked !== d) changes.push(`第 ${i + 1} 镜 ${d} → ${picked} 秒`)
    return n + picked
  }, 0)
  const timed = !rewrite && !!src?.beats?.length && src.beats.every((b) => b.explicitTiming)
  return (
    <section className="wf-board-mode" aria-label="分镜编排">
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
      {current === 'strict' && (tooLong >= 0 || !allowed.length) ? (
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
      {error && <p role="alert">模式未保存，请重试。</p>}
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
