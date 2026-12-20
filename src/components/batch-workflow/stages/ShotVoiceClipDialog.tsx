'use client'

import { useEffect, useRef, useState } from 'react'
import { ViewportDialogLayer } from '@/components/frameos/ViewportDialogLayer'
import { useDismissableDialog } from '@/components/ui/useDismissableDialog'
import { toPlayableAudioUrl } from '@/lib/media/image-url'
import type { VoiceLibraryConsent, VoiceLibraryPlan } from '@/lib/batch-workflow/voice-library'
import type { VideoShotTake, WorkflowAssetItem } from '@/lib/batch-workflow/types'

function describeLibraryChange(plan: VoiceLibraryPlan) {
  const role = `${plan.inherited ? '主角色' : '角色'}「${plan.title}」`
  if (plan.create) return `将当前图片和音色一起保存为本作品的${role}。`
  const action = plan.classify ? `将「${plan.title}」归类为角色并绑定音色。` : `更新${role}的音色。`
  return plan.personal ? `将音频保存到我的个人库，${action}当前作品保留截取的音频。` : `在本作品的资产库中${action}`
}

export interface VoiceClipResult {
  materialId: string
  url: string
  title: string
  durationSeconds: number
}
export interface VoiceClipSelection {
  shotId: string
  takeIndex: number
  taskId: string | null
  startSec: number
  endSec: number
}

export function ShotVoiceClipDialog({ shotId, title, take, videoUrl, characters, onExtract, onPreviewLibrary, onBind, onClose }: {
  shotId: string; title: string; take: VideoShotTake; videoUrl: string; characters: WorkflowAssetItem[]
  onExtract: (selection: VoiceClipSelection) => Promise<VoiceClipResult>
  onPreviewLibrary?: (assetId: string, voiceId: string) => Promise<VoiceLibraryPlan>
  onBind: (payload: { assetItemId: string; voiceMaterialId: string; librarySync?: VoiceLibraryConsent }) => Promise<void>
  onClose: () => void
}) {
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(Math.min(10, take.durationSec))
  const [duration, setDuration] = useState(take.durationSec)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const previewingRange = useRef(false)
  const [sample, setSample] = useState<(VoiceClipResult & { start: number; end: number }) | null>(null)
  const [characterId, setCharacterId] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [sync, setSync] = useState(false)
  const [plan, setPlan] = useState<VoiceLibraryPlan | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [retry, setRetry] = useState(0)
  const [replace, setReplace] = useState(false)
  const canSync = !sync || (!!plan && (!plan.replace || replace))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [listening, setListening] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const sampleMatches = sample?.start === start && sample.end === end
  const character = characters.find((c) => c.id === characterId)
  const valid = Number.isFinite(start) && Number.isFinite(end) && start >= 0
    && end <= duration && end - start >= 0.5 && end - start <= 30
  const { requestClose, onBackdropMouseDown } = useDismissableDialog({ onClose, busy })

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panel.current?.focus()
    return () => previous?.focus()
  }, [])
  useEffect(() => {
    audio.current?.pause()
    setListening(false)
    setConfirmed(false)
    setSync(false)
  }, [start, end, characterId])

  useEffect(() => {
    setPlan(null)
    setReplace(false)
    setPreviewError('')
    if (!sync || !onPreviewLibrary || !characterId || !sampleMatches || !sample) return
    let active = true
    onPreviewLibrary(characterId, sample.materialId).then((value) => {
      if (active) setPlan(value)
    }).catch((e) => {
      if (active) setPreviewError(e instanceof Error ? e.message : '无法检查资产库角色。')
    })
    return () => { active = false }
  }, [sync, characterId, sampleMatches, sample, onPreviewLibrary, retry])

  const extract = async () => {
    if (!valid || busy) return
    video.current?.pause()
    audio.current?.pause()
    setBusy(true)
    setError('')
    try {
      const result = await onExtract({ shotId, takeIndex: take.takeIndex, taskId: take.taskId ?? null, startSec: start, endSec: end })
      setSync(false)
      setSample({ ...result, start, end })
      setListening(false)
      setConfirmed(false)
    } catch (e) { setError(e instanceof Error ? e.message : '截取失败，请重试。') }
    finally { setBusy(false) }
  }
  const bind = async () => {
    if (!sampleMatches || !sample || !character || !confirmed || !canSync || busy) return
    setBusy(true)
    setError('')
    try {
      await onBind({ assetItemId: character.id, voiceMaterialId: sample.materialId,
        ...(sync && plan ? { librarySync: { token: plan.token, replace } } : {}),
      })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '绑定失败，请重试。')
      if (sync) { setConfirmed(false); setRetry((n) => n + 1) }
    }
    finally { setBusy(false) }
  }
  const toggleSource = async () => {
    const source = video.current
    if (!source) return
    audio.current?.pause()
    setListening(false)
    previewingRange.current = false
    if (!source.paused) { source.pause(); return }
    if (source.ended || source.currentTime >= duration) { source.currentTime = 0; setPosition(0) }
    try { await source.play() }
    catch { setError('无法播放来源视频，请重试。') }
  }
  const markPosition = (boundary: 'start' | 'end') => {
    const source = video.current
    if (!source) return
    // Read the media clock at click time; timeupdate events are less frequent.
    const seconds = Math.min(duration, Math.round(source.currentTime * 100) / 100)
    previewingRange.current = false
    if (boundary === 'start') setStart(seconds)
    else setEnd(seconds)
    setPosition(seconds)
    setError('')
  }
  const seekSource = (seconds: number) => {
    const source = video.current
    if (!source || !Number.isFinite(seconds)) return
    previewingRange.current = false
    source.currentTime = Math.min(duration, Math.max(0, seconds))
    setPosition(source.currentTime)
  }
  const previewSource = async () => {
    if (!video.current || !valid) return
    audio.current?.pause()
    setListening(false)
    previewingRange.current = true
    video.current.currentTime = start
    setPosition(start)
    try { await video.current.play() }
    catch { setError('无法播放来源视频，请重试。') }
  }
  const previewSample = async () => {
    if (!audio.current) return
    video.current?.pause()
    if (listening) { audio.current.pause(); setListening(false); return }
    audio.current.currentTime = 0
    try { await audio.current.play(); setListening(true) }
    catch { setError('无法播放音频，请重试。') }
  }

  return <ViewportDialogLayer>
    <div className="wf-modal-backdrop" onMouseDown={onBackdropMouseDown}>
      <div className="wf-modal is-md wf-voice-clip" role="dialog" aria-modal="true" aria-labelledby="voice-clip-title"
        ref={panel} tabIndex={-1} onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          const nodes = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')
          if (!nodes?.length) { event.preventDefault(); return }
          const first = nodes[0], last = nodes[nodes.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
            event.preventDefault(); last.focus()
          } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) {
            event.preventDefault(); first.focus()
          }
        }}>
        <div className="wf-modal-head">
          <strong id="voice-clip-title">截取声音 · 绑定角色卡</strong>
          <button type="button" className="wf-btn wf-btn-ghost" disabled={busy} onClick={() => void requestClose()}>关闭</button>
        </div>
        <div className="wf-modal-body wf-voice-clip-body">
          <p>{title} · v{take.takeIndex}</p>
          <video ref={video} src={videoUrl} preload="metadata" playsInline className="wf-voice-clip-video"
            onLoadedMetadata={() => {
              const d = video.current?.duration
              if (d && Number.isFinite(d)) { setDuration(d); setEnd((e) => Math.min(e, d)) }
            }}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); previewingRange.current = false }}
            onSeeked={() => { if (video.current) setPosition(video.current.currentTime) }}
            onTimeUpdate={() => {
              const source = video.current
              if (!source) return
              setPosition(source.currentTime)
              if (previewingRange.current && source.currentTime >= end) {
                source.pause()
                source.currentTime = end
                setPosition(end)
                previewingRange.current = false
              }
            }}
            onError={() => setError('来源视频无法加载，请关闭后重新选择。')} />
          <div className="wf-voice-clip-player">
            <div className="wf-voice-clip-actions">
              <button type="button" className="wf-btn wf-btn-primary" disabled={busy} onClick={() => void toggleSource()}>{playing ? '暂停原片' : '播放原片'}</button>
              <span className="wf-voice-clip-time" aria-label="当前播放时间">{position.toFixed(2)} / {duration.toFixed(2)} 秒</span>
            </div>
            <input aria-label="原片播放进度" type="range" min={0} max={duration} step={0.01} value={Math.min(position, duration)} disabled={busy}
              onChange={(e) => seekSource(Number(e.target.value))} />
            <div className="wf-voice-clip-actions">
              <button type="button" className="wf-btn" disabled={busy} onClick={() => markPosition('start')}>设为起点</button>
              <button type="button" className="wf-btn" disabled={busy} onClick={() => markPosition('end')}>设为终点</button>
            </div>
            <p>先播放原片，听到需要的位置时标记起点和终点。也可暂停、拖动播放进度后标记。</p>
          </div>
          <fieldset disabled={busy} className="wf-voice-clip-fields">
            <legend>截取区间（0.5–30 秒）</legend>
            <label>起点（秒）<input className="fos-input" aria-label="截取起点" type="number" min={0} max={duration} step={0.01} value={Number.isFinite(start) ? start : ''}
              onChange={(e) => setStart(e.target.value === '' ? NaN : Number(e.target.value))} />
              <input aria-label="拖动截取起点" type="range" min={0} max={duration} step={0.01} value={Number.isFinite(start) ? start : 0}
                onChange={(e) => setStart(Number(e.target.value))} /></label>
            <label>终点（秒）<input className="fos-input" aria-label="截取终点" type="number" min={0} max={duration} step={0.01} value={Number.isFinite(end) ? end : ''}
              onChange={(e) => setEnd(e.target.value === '' ? NaN : Number(e.target.value))} />
              <input aria-label="拖动截取终点" type="range" min={0} max={duration} step={0.01} value={Number.isFinite(end) ? end : 0}
                onChange={(e) => setEnd(Number(e.target.value))} /></label>
          </fieldset>
          {!valid && <p role="status">请在视频时长内选择 0.5–30 秒的区间，终点须晚于起点。</p>}
          <div className="wf-voice-clip-actions">
            <button type="button" className="wf-btn" disabled={!valid || busy} onClick={() => void previewSource()}>试听选段</button>
            <button type="button" className="wf-btn" disabled={busy} onClick={() => { video.current?.pause(); audio.current?.pause(); setListening(false) }}>停止</button>
            <button type="button" className="wf-btn wf-btn-primary" disabled={!valid || busy || sampleMatches} onClick={() => void extract()}>
              {busy ? '处理中…' : sampleMatches ? '已截取' : '截取音频'}</button>
          </div>
          <p>保留这段原声中的人声、音乐与音效；建议选择清晰的单人对白。截取与绑定不会发起模型生成。</p>
          {sampleMatches && sample && <div className="wf-voice-clip-sample">
            <audio ref={audio} src={toPlayableAudioUrl(sample.url) || undefined} onEnded={() => setListening(false)} onError={() => { setListening(false); setError('音频加载失败，请重试。') }} />
            <p>{sample.title}</p>
            <button type="button" className="wf-btn" disabled={busy} onClick={() => void previewSample()}>{listening ? '暂停音频' : '试听截取音频'}</button>
            <fieldset disabled={busy} className="wf-voice-clip-characters">
              <legend>选择要绑定的角色</legend>
              {characters.map((c) => <button type="button" className="wf-btn" key={c.id} aria-pressed={characterId === c.id}
                onClick={() => setCharacterId(c.id)}>{c.name}{c.voiceMaterialId ? ' · 已有音色' : ''}</button>)}
            </fieldset>
            {!characters.length && <p>暂无角色资产，请先在 S3 建立角色；截取音频已保存在素材库。</p>}
            {character && <>
              {character.voiceMaterialId && <p>采用后将替换当前工作流中「{character.name}」的音色，原音频仍保留在素材库。</p>}
              <label className="wf-voice-clip-confirm"><input type="checkbox" role="switch" className="wf-switch" checked={confirmed} disabled={busy}
                onChange={(e) => setConfirmed(e.target.checked)} />我已试听，确认这段声音属于「{character.name}」</label>
              {onPreviewLibrary && <div className="wf-voice-library">
                <label className="wf-voice-clip-confirm"><input type="checkbox" role="switch" className="wf-switch" checked={sync} disabled={busy}
                  onChange={(e) => { setSync(e.target.checked); setConfirmed(false); setError('') }} />同步到资产库角色</label>
                {sync && (previewError ? <div role="alert">{previewError} <button className="wf-btn" type="button" disabled={busy} onClick={() => setRetry((n) => n + 1)}>重新检查</button></div>
                  : !plan ? <p role="status">正在检查角色图和音色…</p> : <>
                    <p>{describeLibraryChange(plan)}继承音色的造型会同步更新，独立设置的其他造型保持不变。</p>
                    {plan.replace && <label className="wf-voice-clip-confirm"><input type="checkbox" role="switch" className="wf-switch" checked={replace} disabled={busy}
                      onChange={(e) => setReplace(e.target.checked)} />确认替换资产库「{plan.title}」的已有音色，保留原音频素材</label>}
                  </>)}
              </div>}
              {!sync && <p>只绑定当前条目的 S3 角色卡，资产库角色保持不变。</p>}
              <button type="button" className="wf-btn wf-btn-primary" disabled={busy || !confirmed || !canSync} onClick={() => void bind()}>{sync ? '绑定并同步到资产库' : '绑定到角色卡'}</button>
            </>}
          </div>}
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
    </div>
  </ViewportDialogLayer>
}
