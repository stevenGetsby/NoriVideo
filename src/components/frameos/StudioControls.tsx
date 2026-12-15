'use client'

import { useSession } from 'next-auth/react'
import { useEffect, useRef, useState } from 'react'
import { AppIcon } from '@/components/ui/icons'
import Search from '@/components/ui/icons/ph/magnifying-glass'
import Close from '@/components/ui/icons/ph/x'
import { useNoriTheme } from '@/lib/theme/useNoriTheme'

const avatars = [
  '/logo-small.png',
  ...['ancient-realistic', 'xianxia-fantasy', 'korean-fantasy-cg', 'chinese-classic-2d', 'anime'].map(
    (n) => `/images/workflow-styles/${n}.webp`,
  ),
]
const options = [
  ['grid', '画布点阵网格', true],
  ['motion', '连线电流动效', true],
  ['map', '显示小地图', false],
  ['lm-quick-open', '展开快捷引用', true],
] as const
const keyFor = (name: string) => (name === 'lm-quick-open' ? name : `studio.v1.${name}`)
export function studioFlag(name: string, defaultValue: boolean) {
  try {
    const raw = localStorage.getItem(keyFor(name))
    return raw === null ? defaultValue : raw === 'true'
  } catch {
    return defaultValue
  }
}
function useAvatar() {
  const { data } = useSession()
  const key = keyFor('avatar.' + (data?.user?.id || 'guest'))
  const [index, setIndex] = useState(0)
  useEffect(() => {
    const read = () => {
      try {
        setIndex(Number(localStorage.getItem(key)) || 0)
      } catch {
        setIndex(0)
      }
    }
    read()
    window.addEventListener('studio-avatar', read)
    return () => window.removeEventListener('studio-avatar', read)
  }, [key])
  return {
    index,
    choose: (i: number) => {
      setIndex(i)
      try {
        localStorage.setItem(key, String(i))
      } catch {}
      window.dispatchEvent(new Event('studio-avatar'))
    },
  }
}
export function StudioAvatar() {
  const { index } = useAvatar()
  return <img className="studio-avatar" alt="" src={avatars[index] || avatars[0]} />
}
export function StudioPreferences() {
  const { index, choose } = useAvatar()
  const { preference, setPreference, resolved } = useNoriTheme()
  const [flags, setFlags] = useState(() =>
    Object.fromEntries(options.map(([k, , def]) => [k, studioFlag(k, def)])),
  )
  const toggle = (key: string, enabled: boolean) => {
    setFlags((f) => ({ ...f, [key]: enabled }))
    try {
      localStorage.setItem(keyFor(key), String(enabled))
    } catch {}
    window.dispatchEvent(new CustomEvent('studio-preference', { detail: { key, enabled } }))
  }
  return (
    <div className="studio-prefs">
      <strong>选择头像</strong>
      <div>
        {avatars.map((src, i) => (
          <button
            type="button"
            key={src}
            aria-pressed={index === i}
            aria-label={`头像 ${i + 1}`}
            onClick={() => choose(i)}
          >
            <img className="studio-avatar" src={src} alt="" />
          </button>
        ))}
      </div>
      <strong>画布偏好</strong>
      {options.map(([k, label]) => (
        <label key={k}>
          {label}
          <input type="checkbox" role="switch" checked={flags[k]} onChange={(e) => toggle(k, e.target.checked)} />
        </label>
      ))}
      <label>
        跟随系统明暗模式
        <input
          type="checkbox"
          role="switch"
          checked={preference === 'system'}
          onChange={(e) => setPreference(e.target.checked ? 'system' : resolved)}
        />
      </label>
      <small>头像和画布偏好保存在当前浏览器。</small>
    </div>
  )
}

export type StudioResult = { id: string; name: string; kind: string; text?: string; select: () => void }
export function StudioSearchTrigger({ canvas }: { canvas: boolean }) {
  const [items, setItems] = useState<StudioResult[] | null>(null)
  useEffect(() => {
    const open = () => {
      const detail: { items?: StudioResult[] } = {}
      if (canvas) window.dispatchEvent(new CustomEvent('studio-node-search', { detail }))
      setItems(
        detail.items ??
          Array.from(
            document.querySelectorAll<HTMLElement>(
              '.fos-sidebar .fos-nav-item[href],.ps-grid .ps-open,.works-project-main[href],.sg-card',
            ),
          ).map((el, i) => ({
            id: String(i),
            name: el.querySelector('strong,h3')?.textContent || el.textContent?.trim() || '',
            kind: el.closest('.fos-sidebar') ? '工作空间' : el.closest<HTMLElement>('.studio-gallery')?.dataset.kind || '项目',
            text: el.dataset.search,
            select: () => el.click(),
          })),
      )
    }
    const key = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !e.isComposing &&
        !document.querySelector('dialog[open],[aria-modal=true]') &&
        !(e.target instanceof Element && e.target.closest('textarea,input,[contenteditable=true]'))
      ) {
        e.preventDefault()
        open()
      }
    }
    window.addEventListener('studio-search', open)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('studio-search', open)
      window.removeEventListener('keydown', key)
    }
  }, [canvas])
  return (
    <>
      <button
        type="button"
        className="studio-search-trigger"
        aria-label="搜索"
        title="搜索 · ⌘/Ctrl K"
        onClick={() => window.dispatchEvent(new Event('studio-search'))}
      >
        <Search />
        <span>搜索</span>
      </button>
      {items && <Finder items={items} canvas={canvas} close={() => setItems(null)} />}
    </>
  )
}
function Finder({ items, canvas, close }: { items: StudioResult[]; canvas: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, text] = useState(''),
    [content, byContent] = useState(false),
    [index, move] = useState(0),
    [kind, filter] = useState('')
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s/g,'').toLowerCase()
  const needle = normalize(query)
  const results = items.filter(x => (!kind || x.kind === kind) && (!needle || normalize(canvas ? (content ? x.text || '' : x.name) : [x.name,x.text].join(' ')).includes(needle)))
  if (!canvas) results.sort((a,b) => Number(a.kind==='工作空间') - Number(b.kind==='工作空间') || a.kind.localeCompare(b.kind))
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  useEffect(() => {
    dialog.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index])
  const pick = (x: StudioResult) => {
    dialog.current?.close()
    close()
    x.select()
  }
  return (
    <dialog
      className={`studio-finder${canvas ? '' : ' sg-finder'}`}
      ref={dialog}
      aria-label="搜索"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          move((i) => (i + (e.key === 'ArrowUp' ? -1 : 1) + results.length) % (results.length || 1))
        } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement && results[index]) {
          e.preventDefault()
          pick(results[index])
        }
      }}
    >
      {!canvas && <header><strong>搜索页面与项目</strong><button type="button" aria-label="关闭搜索" onClick={close}><Close /></button></header>}
      <header>
        <Search />
        <input
          placeholder={canvas ? '搜索画布节点…' : '搜索页面或当前项目…'}
          value={query}
          onChange={(e) => {
            text(e.target.value)
            move(0)
          }}
        />
        {canvas ? <button type="button" aria-label="关闭搜索" onClick={close}><Close /></button> : <kbd>Esc</kbd>}
      </header>
      <nav>
        {canvas &&
          ['名称', '提示词 / 内容'].map((label, i) => (
            <button
              type="button"
              key={i}
              aria-pressed={content === !!i}
              onClick={() => {
                byContent(!!i)
                move(0)
              }}
            >
              {label}
            </button>
          ))}
        <select
          aria-label="类型"
          value={kind}
          onChange={(e) => {
            filter(e.target.value)
            move(0)
          }}
        >
          <option value="">全部类型</option>
          {Array.from(new Set(items.map((x) => x.kind))).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </nav>
      <section>
        {results.map((x, i) => canvas ? (
          <button type="button" key={x.id} aria-current={index === i} onClick={() => pick(x)}>
            <small>{x.kind}</small>
            <span>
              {x.name}
              {content && <small>{x.text?.slice(0, 125)}</small>}
            </span>
          </button>
        ) : [
          results[i-1]?.kind !== x.kind && <h3 key={`group-${x.kind}`}>{x.kind}</h3>,
          <button type="button" key={x.id} title={[x.text,x.name].filter(Boolean).join(' / ')} aria-current={index===i} onClick={()=>pick(x)}>
            <AppIcon name={x.kind==='工作空间'?'arrowRight':x.kind==='工作流'?'clapperboard':'folderOpen'}/><span>{x.name}</span>
          </button>,
        ])}
        {!results.length && <p>没有匹配结果</p>}
      </section>
      <footer>↑ ↓ 选择　 Enter 定位　 Esc 关闭</footer>
    </dialog>
  )
}
