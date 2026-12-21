'use client'

import { useEffect, useRef, useState } from 'react'
import { ViewportDialogLayer } from '@/components/frameos/ViewportDialogLayer'
import { useDismissableDialog } from '@/components/ui/useDismissableDialog'
import { toPlayableVideoUrl } from '@/lib/media/image-url'
import { retryVideoProxy } from '@/lib/media/retry-video-proxy'
import type { HistorySelection, reviewableHistory } from '@/lib/batch-workflow/video-version'

export type AcceptHistory = (selections: HistorySelection[], expectedRevision: number) => Promise<void>

type Props = {
  rows: ReturnType<typeof reviewableHistory>
  revision: number
  onAccept: AcceptHistory
  onClose: () => void
}

export function ShotHistoryDialog({ rows, revision, onAccept, onClose }: Props) {
  const [snapshot] = useState(() => ({ rows, revision }))
  const [selected, setSelected] = useState<string[]>([])
  const [preview, setPreview] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const panel = useRef<HTMLDivElement>(null)
  const { requestClose, onBackdropMouseDown } = useDismissableDialog({ onClose, busy })
  const changed = snapshot.revision !== revision || rows.length !== snapshot.rows.length || rows.some(({ selection }, i) => {
    const old = snapshot.rows[i].selection
    return selection.shotId !== old.shotId || selection.takeIndex !== old.takeIndex || selection.acceptVersion !== old.acceptVersion
  })
  const all = selected.length === snapshot.rows.length
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panel.current?.focus()
    return () => previous?.focus()
  }, [])

  async function submit() {
    if (sending.current || changed || !selected.length) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      await onAccept(snapshot.rows.map(r => r.selection).filter(s => selected.includes(s.shotId)), snapshot.revision)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请刷新后重新核对。')
      sending.current = false
      setBusy(false)
    }
  }

  return <ViewportDialogLayer>
    <div className="wf-modal-backdrop" onMouseDown={onBackdropMouseDown}>
      <div className="wf-modal is-md wf-history-dialog" role="dialog" aria-modal="true" aria-labelledby="history-title"
        tabIndex={-1} ref={panel} onKeyDown={event => {
          if (event.key !== 'Tab') return
          const nodes = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled,video[controls]')
          const first = nodes[0], last = nodes[nodes.length - 1]
          if (!first || (event.shiftKey ? event.target === first || event.target === panel.current : event.target === last)) {
            event.preventDefault()
            if (first) (event.shiftKey ? last : first).focus()
          }
        }}>
        <div className="wf-modal-head"><strong id="history-title">批量核对并沿用</strong>
          <button type="button" className="wf-btn wf-btn-sm" disabled={busy} onClick={requestClose}>取消</button>
        </div>
        <div className="wf-modal-body">
          <p>请核对当前分镜、素材与历史画面。选中的视频将计入完成度，参与连播和导出。不会重新生成或扣费。</p>
          <button className="wf-btn wf-btn-sm" type="button" disabled={busy || changed}
            onClick={() => setSelected(all ? [] : snapshot.rows.map(r => r.selection.shotId))}>
            {all ? '取消全选' : `全选 ${snapshot.rows.length} 镜`}
          </button>
          {snapshot.rows.map(({ shot, take }) => {
            const id = shot.shotId
            const url = toPlayableVideoUrl(take.videoUrl || take.storageKey || null)
            return <section key={id}>
              <label><input type="checkbox" disabled={busy || changed} checked={selected.includes(id)}
                onChange={() => setSelected(prev => prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id])} />
                第 {shot.shotIndex} 镜 · {shot.title}</label>
              <p><b>当前分镜 · {shot.durationSec} 秒</b>　{shot.videoPrompt}</p>
              <p><b>历史视频 v{take.takeIndex} · {take.durationSec} 秒</b>　{take.prompt}</p>
              {url && <button className="wf-btn wf-btn-sm" type="button" aria-expanded={preview === id}
                onClick={() => setPreview(preview === id ? undefined : id)}>{preview === id ? '收起预览' : '预览历史视频'}</button>}
              {preview === id && url && <video src={url} onError={event => { retryVideoProxy(event.currentTarget) }} controls playsInline className="wf-voice-clip-video" />}
            </section>
          })}
        </div>
        <div className="wf-modal-foot">
          {!busy && (changed || error) && <span role="alert">{changed ? '镜头已更新，请关闭后重新核对。' : error}</span>}
          <button type="button" className="wf-btn wf-btn-primary" disabled={!selected.length || busy || changed}
            onClick={submit}>{busy ? '保存中…' : `确认沿用 ${selected.length} 镜`}</button>
        </div>
      </div>
    </div>
  </ViewportDialogLayer>
}
