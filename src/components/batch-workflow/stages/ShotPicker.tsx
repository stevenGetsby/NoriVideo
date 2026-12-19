'use client'
import { useState } from 'react'
import type { VideoGenShotEntry, WorkflowAssetItem } from '@/lib/batch-workflow/types'
import { readyTake } from '@/lib/batch-workflow/video-version'
import { formatPointsFromCny } from '@/lib/batch-workflow/progress-estimate'
import { confirmAction } from '@/lib/ui/feedback'

export function ShotPicker({
  shots,
  history,
  busy,
  prices,
  assets,
  submit,
  bind,
}: {
  shots: VideoGenShotEntry[]
  history: Set<string>
  busy: Set<string>
  prices?: Record<string, number | null>
  assets: WorkflowAssetItem[]
  submit: (ids: string[]) => Promise<boolean>
  bind?: () => void
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const available = shots.filter(
    (s) => !busy.has(s.shotId) && !s.takes.some((t) => t.status === 'queued' || t.status === 'processing'),
  )
  const chosen = available.filter((s) => selected.includes(s.shotId))
  const seconds = chosen.reduce((n, s) => n + s.durationSec, 0)
  const amount = chosen.every((s) => typeof prices?.[s.shotId] === 'number')
    ? formatPointsFromCny(
        chosen.reduce((n, s) => n + prices![s.shotId]!, 0),
        { unit: true, approx: true },
      )
    : '暂无报价，按实际用量计费'
  const failed = available.filter((s) => s.takes.at(-1)?.status === 'failed')
  const changed = available.filter((s) => history.has(s.shotId))
  const voices = assets.filter(
    (a) => a.kind === 'character' && !a.voiceMaterialId && shots.some((s) => s.referencedAssetIds?.includes(a.id)),
  )
  function choose(list: VideoGenShotEntry[]) {
    setSelected(list.map((s) => s.shotId))
  }
  async function generate() {
    if (sending || !chosen.length) return
    setSending(true)
    try {
      if (
        !(await confirmAction({
          title: `仅生成所选 ${chosen.length} 镜？`,
          message: `第 ${chosen.map((s) => s.shotIndex).join('、')} 镜，共 ${seconds} 秒。${amount}。已有视频保留，新版本另行收费，其他分镜不变。`,
          confirmLabel: '确认生成',
          focusCancel: true,
        }))
      )
        return
      if (await submit(chosen.map((s) => s.shotId))) setSelected([])
    } catch {
      /* Stage handler reports failures. */
    } finally {
      setSending(false)
    }
  }
  return (
    <details className="wf-batch-pick" open={history.size > 0 || undefined}>
      <summary>
        选镜试生成 · {history.size ? `${history.size} 镜历史视频待核对，导出将跳过` : '保留全稿'}
        {voices.length ? ` · ${voices.length} 个角色未绑音色` : ''}
      </summary>
      <div className="wf-batch-options">
        {voices.length > 0 && (
          <div style={{ width: '100%' }}>
            未直接绑定音色 · {voices.map((v) => v.name).join('、')}。跨镜声音可能变化，参考音频需模型支持。{' '}
            {bind && (
              <button type="button" className="wf-btn wf-btn-xs" onClick={bind}>
                去资产配音色
              </button>
            )}
          </div>
        )}
        <button
          type="button"
          className="wf-btn wf-btn-xs"
          onClick={() => choose(available.filter((s) => shots.indexOf(s) < 2))}
        >
          前 2 镜
        </button>
        <button
          type="button"
          className="wf-btn wf-btn-xs"
          onClick={() => choose(available.filter((s) => shots.indexOf(s) < 5))}
        >
          前 5 镜
        </button>
        <button
          type="button"
          className="wf-btn wf-btn-xs"
          onClick={() => choose(available.filter((s) => !readyTake(s) && !s.takes.length))}
        >
          未生成
        </button>
        <button type="button" className="wf-btn wf-btn-xs" disabled={!changed.length} onClick={() => choose(changed)}>
          待核对 {changed.length}
        </button>
        <button type="button" className="wf-btn wf-btn-xs" disabled={!failed.length} onClick={() => choose(failed)}>
          失败 {failed.length}
        </button>
        <button type="button" className="wf-btn wf-btn-xs" onClick={() => choose([])}>
          清空
        </button>
        <div className="wf-shot-list">
          {shots.map((s) => (
            <label key={s.shotId}>
              <input
                className="wf-agent-check"
                type="checkbox"
                disabled={sending || !available.includes(s)}
                checked={chosen.includes(s)}
                onChange={(e) =>
                  setSelected(e.target.checked ? [...selected, s.shotId] : selected.filter((id) => id !== s.shotId))
                }
              />
              第 {s.shotIndex} 镜 · {s.durationSec} 秒
              {history.has(s.shotId) ? ' · 历史' : readyTake(s) ? ' · 已有视频' : ''}
            </label>
          ))}
        </div>
        <strong>
          {chosen.length} 镜 · {seconds} 秒 · {amount}
        </strong>
        <button
          type="button"
          className="wf-btn wf-btn-primary"
          disabled={sending || !chosen.length}
          onClick={generate}
        >
          只生成所选
        </button>
      </div>
    </details>
  )
}
