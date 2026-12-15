'use client'

import { useEffect, useRef, useState } from 'react'
import Dots from '@/components/ui/icons/ph/dots-three'
import { AppIcon } from '@/components/ui/icons'
import { ViewportPopover } from '@/components/ui/viewport-popover'
import type { GalleryEntry } from './StudioGallery'

export type MutateEntry = (id: string, name: string | null) => Promise<void>

export function GalleryActions({
  entry,
  workflow,
  mutate,
}: {
  entry: GalleryEntry
  workflow: boolean
  mutate: MutateEntry
}) {
  const [mode, setMode] = useState<'menu' | 'rename' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const subject = workflow ? '批次' : '作品'
  const rename = mode === 'rename'
  const close = () => {
    if (submitting.current) return
    setError('')
    setMode(null)
    trigger.current?.focus()
  }
  useEffect(() => {
    const node = dialog.current
    if (!node) return
    node.showModal()
    if (input.current) {
      input.current.focus()
      input.current.select()
    }
    return () => node.close()
  }, [mode])
  if (!entry.canRename && !entry.canDelete) return null
  const label = (rename ? '重命名' : '删除') + subject
  return (
    <>
      <button
        type="button"
        ref={trigger}
        aria-label={`管理${subject}「${entry.name}」`}
        title={`${subject}操作`}
        aria-expanded={mode === 'menu'}
        aria-haspopup="menu"
        className="sg-more"
        onClick={() => setMode(mode === 'menu' ? null : 'menu')}
      >
        <Dots size={22} />
      </button>
      {mode === 'menu' && (
        <ViewportPopover
          role="menu"
          aria-label={`${subject}操作`}
          className="sg-actions fos-viewport-theme"
          anchorRef={trigger}
          width={164}
          onClose={() => setMode(null)}
          closeOnOutsideWheel
          onKeyDown={(event) => {
            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
            event.preventDefault()
            const items = Array.from(event.currentTarget.querySelectorAll('button'))
            const delta = event.key === 'ArrowDown' ? 1 : -1
            items[
              (items.indexOf(document.activeElement as HTMLButtonElement) + delta + items.length) % items.length
            ]?.focus()
          }}
        >
          {entry.canRename && (
            <button autoFocus type="button" role="menuitem" onClick={() => setMode('rename')}>
              <AppIcon name="edit" />
              重命名{subject}
            </button>
          )}
          {entry.canDelete && (
            <button
              autoFocus={!entry.canRename}
              type="button"
              role="menuitem"
              className="sg-danger"
              onClick={() => setMode('delete')}
            >
              <AppIcon name="trash" />
              删除{subject}
            </button>
          )}
        </ViewportPopover>
      )}
      {(rename || mode === 'delete') && (
        <dialog
          className="sg-manage"
          role="dialog"
          aria-modal="true"
          ref={dialog}
          aria-label={label}
          onCancel={(e) => {
            e.preventDefault()
            close()
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (submitting.current) return
              const value = rename ? input.current?.value.trim() || '' : null
              if (value === '') {
                setError('名称不能为空')
                return
              }
              if (value === entry.name) {
                close()
                return
              }
              setError('')
              submitting.current = true
              setBusy(true)
              try {
                await mutate(entry.id, value)
                setMode(null)
                trigger.current?.focus()
              } catch (err) {
                setError(err instanceof Error ? err.message : `${label}失败，请重试。`)
              } finally {
                submitting.current = false
                setBusy(false)
              }
            }}
          >
            <h2>{label}</h2>
            {rename ? (
              <>
                <input
                  aria-label={`${subject}名称`}
                  ref={input}
                  defaultValue={entry.name}
                  maxLength={191}
                  disabled={busy}
                />
                <p>
                  {workflow
                    ? '仅修改此工作流批次的名称，所属作品名称不变。'
                    : '作品名称会同步更新到「我的项目」，作品内各画布的名称不变。'}
                </p>
              </>
            ) : (
              <>
                <strong>确认删除「{entry.name}」？</strong>
                <p>
                  {workflow
                    ? '此批次及其中间产出记录将永久删除，无法恢复。所属作品、其他批次及已同步到资产库和画布的素材不受影响。'
                    : '整个作品（含其中所有画布和工作流）将移入回收站，所有成员都将无法访问。15 天内可恢复，所属项目及其他作品不受影响。'}
                </p>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <footer>
              <button type="button" disabled={busy} autoFocus={!rename} onClick={close}>
                取消
              </button>
              <button disabled={busy} className={rename ? 'sg-save' : 'sg-remove'} type="submit">
                {busy ? '处理中…' : rename ? '保存' : workflow ? '永久删除' : '移入回收站'}
              </button>
            </footer>
          </form>
        </dialog>
      )}
    </>
  )
}
