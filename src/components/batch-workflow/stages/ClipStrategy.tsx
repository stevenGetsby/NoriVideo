'use client'
import { useState } from 'react'
import { clipPlan, pacingError } from '@/lib/batch-workflow/board-pacing'
import type { StoryboardMode, StoryboardStageParams } from '@/lib/batch-workflow/types'

const labels = { fill: '优先充分利用时长', auto: 'Skill 自主编排', range: '自定义时长区间', strict: '按原稿镜组还原' }

type Props = {
  params: StoryboardStageParams
  mode: StoryboardMode
  allowed: number[]
  script: number
  shots?: number[]
  disabled: boolean
  save?: (patch: Partial<StoryboardStageParams>) => Promise<void>
}

export function ClipStrategy({ params, mode, allowed, script, shots, disabled, save }: Props) {
  const strict = mode === 'strict'
  const selected = strict ? 'strict' : (params.clipStrategy ?? 'fill')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [target, setTarget] = useState(String(params.boardTargetSec ?? ''))
  const dirty = target !== String(params.boardTargetSec ?? '')
  const locked = disabled || pending || !save
  const seconds = params.boardTargetSec ?? script
  const plan = clipPlan(params, allowed, seconds)
  const original = clipPlan({}, allowed, seconds)
  const actual = shots?.reduce((a, b) => a + b, 0) ?? 0
  const outside = shots?.filter((s) => !plan.preferred.includes(s)).length
  const update = async (patch: Partial<StoryboardStageParams>) => {
    if (locked || !save) return
    const issue = pacingError({ ...params, boardMode: mode, ...patch }, allowed)
    if (issue) {
      setError(issue)
      return
    }
    setPending(true)
    setError('')
    try {
      await save(patch)
    } catch {
      setError('未能保存，请核对后重试。')
    } finally {
      setPending(false)
    }
  }
  const invalid = pacingError({ ...params, boardMode: mode }, allowed)
  return (
    <div className="wf-clip-strategy">
      <div className="wf-board-mode-row">
        <strong>镜头编排策略</strong>
        <div role="group" aria-label="镜头编排策略">
          {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
            <button
              type="button"
              key={key}
              disabled={locked}
              aria-pressed={selected === key}
              onClick={() => {
                if (key === selected && !invalid) return
                if (key === 'strict') return void update({ boardMode: 'strict' })
                const defaults =
                  key === 'range' &&
                  (!params.clipMinSec ||
                    !params.clipMaxSec ||
                    !allowed.includes(params.clipMinSec) ||
                    !allowed.includes(params.clipMaxSec))
                    ? { clipMinSec: original.min, clipMaxSec: original.max }
                    : {}
                void update({ clipStrategy: key, ...defaults, ...(strict ? { boardMode: 'director' as const } : {}) })
              }}
            >
              {labels[key]}
            </button>
          ))}
        </div>
      </div>
      {strict ? (
        <p>沿用严格还原，按原稿镜组或逐条来源生成。切换其他策略将进入导演优化。</p>
      ) : (
        <>
          {selected === 'range' && (
            <div className="wf-board-mode-row">
              {(['clipMinSec', 'clipMaxSec'] as const).map((field) => (
                <label key={field}>
                  {field === 'clipMinSec' ? '最短偏好' : '最长偏好'}
                  <select
                    className="fos-input"
                    disabled={locked}
                    value={params[field] ?? ''}
                    onChange={(e) => void update({ [field]: Number(e.target.value) })}
                  >
                    {!allowed.includes(params[field] ?? 0) && (
                      <option value={params[field] ?? ''} disabled>
                        请重新选择
                      </option>
                    )}
                    {allowed.map((n) => (
                      <option
                        key={n}
                        value={n}
                        disabled={
                          field === 'clipMinSec' ? n > (params.clipMaxSec ?? Infinity) : n < (params.clipMinSec ?? 0)
                        }
                      >
                        {n} 秒
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          <form
            className="wf-board-mode-row"
            onSubmit={(e) => {
              e.preventDefault()
              void update({ boardTargetSec: target === '' ? null : Number(target) })
            }}
          >
            <label>
              目标总时长
              <input
                type="number"
                className="fos-input"
                min={1}
                max={18000}
                step={1}
                disabled={locked}
                placeholder={script ? `${script}` : '跟随剧本'}
                value={target}
                onChange={(e) => {
                  setError('')
                  setTarget(e.target.value)
                }}
              />
              秒
            </label>
            {dirty && (
              <button className="wf-btn wf-btn-subtle" type="submit" disabled={locked}>
                保存目标
              </button>
            )}
            {(params.boardTargetSec || dirty) && (
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  setTarget('')
                  if (params.boardTargetSec != null) void update({ boardTargetSec: null })
                  else setError('')
                }}
              >
                跟随剧本
              </button>
            )}
            <span>
              {params.boardTargetSec ? `已设 ${seconds} 秒` : `跟随剧本${script ? ` · ${script} 秒` : ''}`}
              {dirty ? ' · 新目标尚未保存' : ''}
            </span>
          </form>
          <p>
            {selected === 'auto'
              ? '镜数和切镜节奏交给 Skill 决定。'
              : !invalid && plan.min
                ? `每次生成优先 ${plan.min}–${plan.max} 秒${plan.estimate ? `，约 ${plan.estimate} 个视频片段` : ''}。一个片段可含多个小镜头，转场、素材限制或收尾时可缩短。`
                : ''}
            总时长为创作目标，模型按可用秒数编排，已有分镜不变。
          </p>
          {!!actual && (
            <p className="wf-board-warning">
              当前稿 {shots?.length} 个片段 · {actual} 秒
              {seconds
                ? `，比目标${actual === seconds ? '无偏差' : `${actual > seconds ? '多' : '少'} ${Number(Math.abs(actual - seconds).toFixed(2))} 秒`}`
                : ''}
              {selected !== 'auto' && outside ? `，${outside} 个片段在优先区间外` : ''}。
            </p>
          )}
        </>
      )}
      {(invalid || error) && <p role="alert">{invalid || error}</p>}
    </div>
  )
}
