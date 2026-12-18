export type NoticeTone = 'success' | 'error' | 'warning' | 'info'

export interface ConfirmOptions {
  title?: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  details?: ReadonlyArray<readonly [string, string]>
  focusCancel?: boolean
}

export interface ConfirmRequest extends ConfirmOptions {
  input?: { initial: string; label: string; accept: (value: string) => void }
  resolve: (confirmed: boolean) => void
}

let noticeHandler: ((message: string, tone: NoticeTone) => void) | null = null
let confirmHandler: ((request: ConfirmRequest) => void) | null = null

export function registerNoticeHandler(handler: typeof noticeHandler) {
  noticeHandler = handler
  return () => {
    if (noticeHandler === handler) noticeHandler = null
  }
}

export function registerConfirmHandler(handler: typeof confirmHandler) {
  confirmHandler = handler
  return () => {
    if (confirmHandler === handler) confirmHandler = null
  }
}

// Never open browser UI or implicitly approve an action when the host is unavailable.
export function notify(message: string, tone: NoticeTone = 'error') {
  noticeHandler?.(message, tone)
}

export function confirmAction(options: ConfirmOptions | string): Promise<boolean> {
  const request = typeof options === 'string' ? { message: options } : options
  if (confirmHandler) {
    const handler = confirmHandler
    return new Promise((resolve) => handler({ ...request, resolve }))
  }
  return Promise.resolve(false)
}

export function promptText(options: ConfirmOptions & { initial: string; label: string }): Promise<string | null> {
  const handler = confirmHandler
  if (!handler) return Promise.resolve(null)
  const { initial, label, ...request } = options
  return new Promise((resolve) => {
    let value = initial
    handler({
      ...request,
      input: {
        initial,
        label,
        accept: (text) => {
          value = text
        },
      },
      resolve: (ok) => resolve(ok ? value : null),
    })
  })
}
