'use client'
import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { usePathname } from 'next/navigation'
import { apiFetch } from '@/lib/api-fetch'
import { scopes, type Notice, type WindowState } from '@/lib/system/publication'

export function useFeed() {
  const { data, status } = useSession()
  const id =
    status === 'authenticated' ? (data?.user as { actorId?: string } | undefined)?.actorId || data?.user?.id : ''
  const [feed, set] = useState<{ id: string; items: Notice[]; error?: boolean }>()
  useEffect(() => {
    if (!id) return
    let valid = true,
      number = 0
    async function read() {
      const n = ++number
      try {
        const response = await apiFetch('/api/system/notices', { cache: 'no-store' })
        if (!response.ok) throw Error()
        const { items } = await response.json()
        if (valid && number === n) set({ id: id!, items })
      } catch {
        if (valid && number === n) set({ id: id!, items: [], error: true })
      }
    }
    void read()
    const timer = setInterval(read, 20000)
    window.addEventListener('focus', read)
    window.addEventListener('pageshow', read)
    return () => {
      valid = false
      clearInterval(timer)
      window.removeEventListener('focus', read)
      window.removeEventListener('pageshow', read)
    }
  }, [id])
  return { id, feed: feed?.id === id ? feed : undefined }
}
function Alert({ item, close }: { item: Notice; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && !el.open && typeof el.showModal === 'function') el.showModal()
    return () => {
      if (el?.open && typeof el.close === 'function') el.close()
    }
  }, [])
  return (
    <dialog className="lm-alert" ref={ref} onCancel={close} aria-label={item.title}>
      <h2>{item.title}</h2>
      <p>{item.body}</p>
      <button className="fos-btn" onClick={close}>
        知道了
      </button>
    </dialog>
  )
}
function Notices() {
  const { feed, id } = useFeed()
  const path = usePathname()
  const [, refresh] = useState(0)
  const key = (n: Notice) => `lm-notice:${id}:${n.id}`
  const item = feed?.items.find((n) => {
    try {
      return (
        !sessionStorage.getItem(key(n)) &&
        (n.placements.includes('banner') ||
          n.placements.includes('modal') ||
          (n.placements.includes('home') && /\/(works|projects|workspace)\/?$/.test(path || '')))
      )
    } catch {
      return false
    }
  })
  if (!item) return null
  const close = () => {
    try {
      sessionStorage.setItem(key(item), '1')
    } catch {}
    refresh((x) => x + 1)
  }
  return item.placements.includes('modal') ? (
    <Alert key={item.id} item={item} close={close} />
  ) : (
    <aside className="lm-strip" role="status">
      <details>
        <summary>{item.title}</summary>
        <p>{item.body}</p>
      </details>
      <button onClick={close}>关闭</button>
    </aside>
  )
}
export function UpgradeStatus() {
  const [state, set] = useState<WindowState>(),
    [restored, done] = useState(false)
  const path = usePathname()
  useEffect(() => {
    let current = true,
      timer = 0,
      waiting = false
    async function check() {
      try {
        const res = await fetch('/api/system/availability', { cache: 'no-store', signal: AbortSignal.timeout(6000) })
        if (!res.ok) return
        const w: WindowState = await res.json()
        if (!current) return
        if (waiting && w.phase === 'normal') done(true)
        waiting = w.phase !== 'normal'
        set(w)
      } catch {
        /* Keep the mounted editor and its local state during a restart. */
      } finally {
        if (current) timer = window.setTimeout(check, waiting ? 4000 : 20000)
      }
    }
    void check()
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [])
  const active = state && state.phase !== 'normal'
  useEffect(() => {
    if (!active) return
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [active])
  if (path?.includes('/admin/')) return null
  if (!state || !active)
    return restored ? (
      <aside className="lm-strip" role="status">
        服务已恢复。请保存当前内容后再刷新。<button onClick={() => done(false)}>继续创作</button>
      </aside>
    ) : (
      <Notices />
    )
  const time = (n: number) =>
    new Date(n).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' })
  const offline = state.phase === 'offline'
  return (
    <aside role="status" className={offline ? 'lm-hold' : 'lm-strip'}>
      <div>
        {offline && <div className="lm-dots" />}
        <strong>
          {state.phase === 'notice'
            ? `系统计划于北京时间 ${time(state.start)} 升级，请及时保存。`
            : offline
              ? '蓝喵正在升级，请稍候'
              : `${scopes[state.scope]}暂时停止新提交，已有任务继续执行。`}
        </strong>{' '}
        <span>预计 {time(state.end)} 恢复（北京时间）</span>
        {offline && <p>请保留此页面，恢复后可继续编辑。不会自动重新提交任务。</p>}
      </div>
    </aside>
  )
}
