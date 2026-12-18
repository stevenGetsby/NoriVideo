'use client'

import { useEffect, useRef, useState } from 'react'
import { AppIcon } from '@/components/ui/icons'
import { FosVideoRepaintTask } from './FosVideoRepaintTask'
import { FosWriterWorkspace } from './FosWriterWorkspace'
import {
  WRITER_TOOL,
  type ScriptStatus,
  type WriterScript,
  type WriterTool,
} from './screenwriterModels'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readApiMessage(value: unknown): string {
  if (!isRecord(value)) return ''
  const error = isRecord(value.error) ? value.error : null
  return typeof error?.message === 'string'
    ? error.message
    : typeof value.message === 'string' ? value.message : ''
}

function displayTime(value: string, relative = false): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return value
  const distance = Date.now() - date.getTime()
  if (relative && distance >= 0 && distance < 60_000) return '刚刚'
  if (relative && distance >= 0 && distance < 60 * 60_000) return `${Math.max(1, Math.floor(distance / 60_000))} 分钟前`
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

function presentScript(script: WriterScript): WriterScript {
  return {
    ...script,
    createdAt: displayTime(script.createdAt),
    updatedAt: displayTime(script.updatedAt, true),
  }
}

export function FosScreenwriter() {
  const [scripts, setScripts] = useState<WriterScript[]>([])
  const [activeId, setActiveId] = useState('')
  const [status, setStatus] = useState<ScriptStatus>('draft')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [repaintOpen, setRepaintOpen] = useState(false)
  const saveTimers = useRef(new Map<string, number>())

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch('/api/video-repaint/scripts', { cache: 'no-store' })
        const payload: unknown = await response.json().catch(() => ({}))
        if (!response.ok || !isRecord(payload) || !Array.isArray(payload.scripts)) {
          throw new Error(readApiMessage(payload) || '剧本读取失败')
        }
        const nextScripts = payload.scripts.filter(isRecord) as unknown as WriterScript[]
        if (cancelled) return
        const presented = nextScripts.map(presentScript)
        setScripts(presented)
        const firstDraft = presented.find((script) => script.status === 'draft')
        const first = firstDraft || presented[0]
        setStatus(first?.status || 'draft')
        setActiveId(first?.id || '')
      } catch (error) {
        if (!cancelled) setNotice(error instanceof Error ? error.message : '剧本读取失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    const pendingSaveTimers = saveTimers.current
    return () => {
      cancelled = true
      pendingSaveTimers.forEach((timer) => window.clearTimeout(timer))
      pendingSaveTimers.clear()
    }
  }, [])

  const [pending,setPending] = useState<Record<string,WriterScript>>({})
  const saves = useRef(new Map<string, Promise<void>>())
  const persistScript = (script: WriterScript) => {
    setPending(prev => ({...prev,[script.id]:script}))
    const currentTimer = saveTimers.current.get(script.id)
    if (currentTimer) window.clearTimeout(currentTimer)
    const timer = window.setTimeout(() => {
      saveTimers.current.delete(script.id)
      const save = (saves.current.get(script.id) || Promise.resolve()).then(async () => {
      try {
        const response = await fetch(`/api/video-repaint/scripts/${encodeURIComponent(script.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: script.title, status: script.status, episodes: script.episodes }),
        })
        const payload: unknown = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(readApiMessage(payload) || '剧本保存失败')
        setPending(prev => {
          if (prev[script.id] !== script) return prev
          const next = {...prev}; delete next[script.id]; return next
        })
      } catch (error) {
        setNotice(error instanceof Error ? error.message : '剧本保存失败')
      }
      })
      saves.current.set(script.id,save)
    }, 650)
    saveTimers.current.set(script.id, timer)
  }

  const deleteScript = async (scriptId: string) => {
    const currentTimer = saveTimers.current.get(scriptId)
    if (currentTimer) window.clearTimeout(currentTimer)
    saveTimers.current.delete(scriptId)
    try {
      const response = await fetch(`/api/video-repaint/scripts/${encodeURIComponent(scriptId)}`, { method: 'DELETE' })
      const payload: unknown = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(readApiMessage(payload) || '剧本删除失败')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '剧本删除失败')
    }
  }

  const handleRepaintSaved = (saved: WriterScript) => {
    const presented = presentScript(saved)
    setScripts((current) => {
      const exists = current.some((script) => script.id === presented.id)
      return exists
        ? current.map((script) => script.id === presented.id ? presented : script)
        : [presented, ...current]
    })
    setActiveId(presented.id)
    setStatus(presented.status)
  }

  const [creating,setCreating] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const createDraft = async (file?:File) => {
    if (creating) return
    setCreating(true)
    try {
      if (file && (file.size > 1600000 || !/\.(txt|md)$/i.test(file.name))) throw new Error('请选择不超过 1.6 MB 的 TXT 或 Markdown 文件')
      const targetScript = file ? await file.text() : ''
      if (file && (!targetScript.trim() || targetScript.includes('\uFFFD'))) throw new Error('请检查文件是否有内容，并以 UTF-8 保存')
      const res = await fetch('/api/video-repaint/scripts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        clientRequestId:crypto.randomUUID(),layout:'episodes',title:file?.name.replace(/\.[^.]+$/,'') || '未命名剧本',targetScript,
      })})
      const payload = await res.json()
      if (!res.ok || !payload.script) throw new Error(readApiMessage(payload) || '创建草稿失败')
      handleRepaintSaved(payload.script)
      setNotice('已保存到个人草稿')
    } catch(e) { setNotice(e instanceof Error ? e.message : '创建失败') }
    finally { setCreating(false) }
  }

  const openRepaint = () => {
    setNotice('')
    setRepaintOpen(true)
  }

  return (
    <div className="writer-page">
      <header className="writer-page-header">
        <h1>剧本库</h1>
        <button type="button" className="wdh-btn wdh-btn--primary" disabled={loading || creating} onClick={()=>void createDraft()}>新建剧本</button>
        <button type="button" className="wdh-btn" disabled={loading || creating} onClick={()=>fileInput.current?.click()}>导入 TXT / MD</button>
        <input hidden ref={fileInput} type="file" accept=".txt,.md" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) void createDraft(file)}}/>
        <button type="button" className="writer-permission-btn" onClick={() => setNotice('剧本只归属于当前登录账号，不会显示其他账号的草稿。')}>
          <AppIcon name="badgeCheck" className="h-3.5 w-3.5" />创作权限
        </button>
        <span className="writer-page-hint">账号私有空间</span>
      </header>

      {repaintOpen ? (
        <FosVideoRepaintTask
          embedded
          onExit={() => setRepaintOpen(false)}
          onSaved={handleRepaintSaved}
        />
      ) : (
        <>
          <section className="writer-create-strip" aria-label="创建剧本">
            <div className="wc-group wc-group--primary">
              <CreateCard tool={WRITER_TOOL} onClick={openRepaint} />
            </div>
          </section>

          <div className="writer-page-body">
            <FosWriterWorkspace
              scripts={scripts}
              setScripts={setScripts}
              activeId={activeId}
              setActiveId={setActiveId}
              status={status}
              setStatus={setStatus}
              onNotice={setNotice}
              loading={loading}
              saving={Boolean(pending[activeId])}
              onScriptChange={persistScript}
              onDeleteScript={deleteScript}
            />
          </div>
        </>
      )}

      {notice ? (
        <div className="writer-toast" role="status">
          <AppIcon name="check" className="h-4 w-4" />
          <span>{notice}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setNotice('')}><AppIcon name="close" className="h-3.5 w-3.5" /></button>
        </div>
      ) : null}

    </div>
  )
}

function CreateCard({ tool, onClick }: { tool: WriterTool; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`create-card create-card--${tool.tone} create-card--flagship`}
      onClick={onClick}
    >
      <span className="create-card-inner">
        <span className="create-card-icon-wrap"><AppIcon name={tool.icon} className="h-5 w-5" /></span>
        <span className="create-card-text">
          <span className="create-card-title-row">
            <span className="create-card-title">{tool.title}</span>
            {tool.badge ? <span className="create-card-badge">{tool.badge}</span> : null}
          </span>
          <span className="create-card-sub">{tool.subtitle}</span>
        </span>
        <AppIcon name="chevronRight" className="create-card-chevron h-4 w-4" />
      </span>
    </button>
  )
}
