'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import { AppIcon } from '@/components/ui/icons'
import { registerConfirmHandler, type ConfirmRequest } from '@/lib/ui/feedback'

export function ConfirmHost() {
  const t = useTranslations('common')
  const pending = useRef<ConfirmRequest[]>([])
  const [current, show] = useState<ConfirmRequest>()
  const dialog = useRef<HTMLDialogElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const messageId = useId()

  useEffect(() => {
    const unregister = registerConfirmHandler((request) => {
      pending.current.push(request)
      if (pending.current.length === 1) show(request)
    })
    return () => {
      unregister()
      for (const request of pending.current.splice(0)) request.resolve(false)
    }
  }, [])

  const settle = useCallback(
    (ok: boolean) => {
      if (!current || pending.current[0] !== current) return
      if (ok && current.input) {
        const value = input.current?.value.trim()
        if (!value) {
          input.current?.focus()
          return
        }
        current.input.accept(value)
      }
      pending.current.shift()
      if (dialog.current?.open) dialog.current.close()
      show(pending.current[0])
      current.resolve(ok)
    },
    [current],
  )

  useEffect(() => {
    const el = dialog.current
    if (!current || !el) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!el.open && typeof el.showModal === 'function') el.showModal()
    if (current.input && input.current) {
      input.current.value = current.input.initial
      input.current.focus()
      input.current.select()
    } else {
      ;(current.danger || current.focusCancel ? cancelRef : confirmRef).current?.focus()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      settle(false)
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('keydown', escape, true)
      if (el.open && typeof el.close === 'function') el.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [current, settle])

  if (!current || typeof document === 'undefined') return null
  return createPortal(
    <dialog
      ref={dialog}
      className="fos-viewport-theme nori-confirm"
      role={current.input ? 'dialog' : 'alertdialog'}
      aria-modal="true"
      aria-labelledby={current.title ? titleId : messageId}
      aria-describedby={current.title ? messageId : undefined}
      onCancel={(event) => {
        event.preventDefault()
        settle(false)
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const box = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          settle(false)
      }}
    >
      <div className="nori-confirm-body">
        <span aria-hidden="true" className={`nori-confirm-icon${current.danger ? ' is-danger' : ''}`}>
          <AppIcon name={current.danger ? 'alert' : 'infoCircle'} />
        </span>
        <div className="nori-confirm-copy">
          {current.title && (
            <h2 id={titleId} className="fos-dialog-title">
              {current.title}
            </h2>
          )}
          <p id={messageId}>{current.message}</p>
        </div>
        {current.details?.length ? (
          <dl>
            {current.details.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {current.input && (
          <label>
            {current.input.label}
            <input
              ref={input}
              className="fos-input"
              autoComplete="off"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  settle(true)
                }
              }}
            />
          </label>
        )}
      </div>
      <footer className="fos-dialog-foot">
        <button ref={cancelRef} type="button" className="fos-btn fos-btn-ghost" onClick={() => settle(false)}>
          {current.cancelLabel || t('cancel')}
        </button>
        <button
          ref={confirmRef}
          type="button"
          className={`fos-btn ${current.danger ? 'works-danger-btn' : 'fos-btn-primary'}`}
          onClick={(event) => {
            if (event.detail < 2) settle(true)
          }}
        >
          {current.confirmLabel || t('confirm')}
        </button>
      </footer>
    </dialog>,
    document.body,
  )
}
