import { createContext, useContext, useCallback, useState, useRef, type ReactNode } from 'react'
import { normalizeCanvasVideoPrefixPrompt } from '@/lib/canvas/global-style-prompt'
import { createPortal } from 'react-dom'
import TextT from '@/components/ui/icons/ph/text-t'
import Waveform from '@/components/ui/icons/ph/waveform'
import Caret from '@/components/ui/icons/ph/caret-down'
import { ViewportPopover } from '@/components/ui/viewport-popover'

// The selected node owns the toolbar. Keep commands in the editor that owns the draft.
export type CommandSlot = { id: string; element: HTMLSpanElement }
export const ToolbarMount = createContext<((id: string, el: HTMLSpanElement | null) => void) | null>(null)
export function NodeCommands({ id }: { id: string }) {
  const mount = useContext(ToolbarMount)
  const attach = useCallback((el: HTMLSpanElement | null) => mount?.(id, el), [id, mount])
  return mount ? <span className="studio-node-commands" ref={attach} /> : null
}

export function VoiceMenu({ count, children }: { count: number; children: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="shot-voices" ref={ref} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Waveform />
        本镜音色 {count}
        <Caret />
      </button>
      {open && (
        <ViewportPopover
          anchorRef={ref}
          onClose={() => setOpen(false)}
          preferredSide="below"
          width={350}
          maxHeight={350}
          role="dialog"
          aria-label="本镜音色"
          className="studio-voice-menu fos-viewport-theme"
        >
          {children}
        </ViewportPopover>
      )}
    </>
  )
}

export function PrefixPreview({ value, hasBody, inspect }: {
  value?: string
  hasBody: boolean
  inspect: () => void
}) {
  const prefix = normalizeCanvasVideoPrefixPrompt(value)
  if (!prefix) return null
  return (
    <button type="button" className="studio-prefix-preview nodrag nowheel" onClick={inspect}
      title={`${prefix}\n点击查看完整拼接提示词`}>
      <strong><TextT />{hasBody ? '统一前置已启用' : '已设前置 · 待填正文'}</strong>
      <span>{prefix}</span>
      <small>预览 ›</small>
    </button>
  )
}

export function PrefixButton({
  value,
  source,
  save,
}: {
  value: string
  source?: string
  save: (text: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState('')
  const [original, setOriginal] = useState('')
  return (
    <>
      <button
        type="button"
        title="视频统一前置提示词"
        aria-label="视频统一前置提示词"
        className={value.trim() ? 'has-prefix' : ''}
        onClick={() => {
          setOriginal(value)
          setDraft(value)
          dialog.current?.showModal()
        }}
      >
        <TextT />
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className="studio-prefix fos-viewport-theme"
          aria-label="视频统一前置提示词"
          onKeyDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <h2>视频统一前置提示词</h2>
          <p>
            {source ? `同步修改文本节点「${source}」。` : '保存后会创建一个统一前置文本节点。'}
            生成时自动加在本画布所有视频提示词之前。每镜正文单独填写，清空并保存可停用前置词。
          </p>
          <textarea
            aria-label="视频统一前置提示词"
            placeholder="输入统一运镜或风格要求…"
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {original !== value && <p role="alert">前置提示词已变化，请关闭后重新打开。</p>}
          <footer>
            <small>{draft.length} / 2000</small>
            <button type="button" onClick={() => dialog.current?.close()}>
              取消
            </button>
            <button
              type="button"
              disabled={original !== value || draft === value || draft.length > 2000 || (!source && !draft.trim())}
              onClick={() => {
                save(draft)
                dialog.current?.close()
              }}
            >
              保存
            </button>
          </footer>
        </dialog>,
        document.body,
      )}
    </>
  )
}
