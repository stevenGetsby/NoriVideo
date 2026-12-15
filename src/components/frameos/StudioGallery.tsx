'use client'

import { useSession } from 'next-auth/react'
import { useState, type ReactNode } from 'react'
import { AppIcon } from '@/components/ui/icons'
import { GalleryActions, type MutateEntry } from './GalleryActions'
import { WorkCover } from './works/WorkCover'

export type GalleryEntry = {
  id: string
  name: string
  updatedAt?: string
  createdById?: string | null
  fallbackUrl?: string | null
  coverImageUrl?: string | null
  group?: string | null
  status?: string
  badge?: string
  canRename?: boolean
  canDelete?: boolean
}

export function StudioGallery({
  title,
  noun,
  entries,
  actions,
  controls,
  loading,
  onOpen,
  mutate,
  create,
  empty,
}: {
  title: string
  noun: '画布' | '工作流'
  entries: GalleryEntry[]
  actions?: ReactNode
  controls?: ReactNode
  loading: boolean
  mutate?: MutateEntry
  onOpen: (id: string) => void
  create?: () => void
  empty?: ReactNode
}) {
  const { data } = useSession()
  const [tab, setTab] = useState(0)
  const actor = data?.user?.id
  const list = entries
    .filter((x) => !tab || (x.createdById && (tab === 1 ? x.createdById === actor : x.createdById !== actor)))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
  return (
    <div className="studio-gallery" data-kind={noun}>
      <header>
        <h1>{title}</h1>
        {actions}
        {create && (
          <button className="sg-add" type="button" onClick={create}>
            <AppIcon name="plus" />
            新建{noun}
          </button>
        )}
      </header>
      <div className="sg-controls">
        <div className="sg-tabs">
          {['最近编辑', '我的' + noun, '团队共享'].map((name, i) => (
            <button
              type="button"
              key={name}
              disabled={!!i && !actor}
              aria-pressed={i === tab}
              onClick={() => setTab(i)}
            >
              {name}
            </button>
          ))}
        </div>
        {controls}
        <button
          type="button"
          className="sg-search"
          onClick={() => window.dispatchEvent(new Event('studio-search'))}
        >
          <AppIcon name="search" />
          搜索
        </button>
      </div>
      <div className="sg-grid">
        {list.map((entry) => (
          <div className="sg-entry" key={entry.id}>
            <button
              type="button"
              data-testid={noun === '画布' ? 'global-canvas-direct-project-entry' : undefined}
              className="sg-card"
              data-search={entry.group}
              onClick={() => onOpen(entry.id)}
              title={[entry.group, entry.name].filter(Boolean).join(' / ')}
            >
              <span className="sg-art">
                <WorkCover project={entry} fallbackUrl={entry.fallbackUrl} />
                {entry.status && <b>{entry.status}</b>}
                {entry.badge && <small>{entry.badge}</small>}
              </span>
              <strong>{entry.name}</strong>
              <span className="sg-meta">
                {entry.updatedAt && new Date(entry.updatedAt).toLocaleDateString('zh-CN')} · {entry.group || noun}
              </span>
            </button>
            {mutate && <GalleryActions entry={entry} workflow={noun === '工作流'} mutate={mutate} />}
          </div>
        ))}
      </div>
      {!list.length &&
        (!loading && empty ? (
          empty
        ) : (
          <p role="status">{loading ? '正在加载…' : `暂无${noun === '画布' ? '可进入的作品' : noun}`}</p>
        ))}
    </div>
  )
}
