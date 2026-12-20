// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfirmHost } from '@/components/ui/ConfirmHost'
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
import { confirmVideoBatch } from '@/components/batch-workflow/video-generation-logic'
import { registerConfirmHandler, type ConfirmRequest } from '@/lib/ui/feedback'

const shots = [{shotId:'a'}, {shotId:'b'}, {shotId:'c'}]
const prices = {a:1, b:2, c:3}
let unregister: (() => void) | undefined
afterEach(() => unregister?.())

it('blocks full generation until explicit consent and defaults to cancel',async()=>{
  const dialog = vi.fn<(request: ConfirmRequest) => void>()
  unregister = registerConfirmHandler(dialog)
  const submit = vi.fn()
  const pending = confirmVideoBatch(shots, [], prices).then(ok=>{ if (ok) submit() })
  expect(submit).not.toHaveBeenCalled()
  const request = dialog.mock.calls[0][0]
  expect(request.focusCancel).toBe(true)
  expect(request.title).toContain('全部 3')
  expect(request.message).toContain('600')
  request.resolve(false)
  await pending
  expect(submit).not.toHaveBeenCalled()
})
it('quotes only remaining targets including a single last shot',async()=>{
  unregister = registerConfirmHandler(request=>{
    expect(request.title).toContain('剩余 1')
    expect(request.message).toContain('200')
    request.resolve(true)
  })
  expect(await confirmVideoBatch(shots,['b'],prices)).toBe(true)
})
it('never shows a partial price as the total',async()=>{
  unregister = registerConfirmHandler(request=>{
    expect(request.message).toContain('暂无完整报价')
    request.resolve(false)
  })
  expect(await confirmVideoBatch(shots,['a','b'],{a:1,b:null})).toBe(false)
})
it('focuses cancel in the real confirmation dialog and Escape declines the batch', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.createElement('div'))
  const prototype = HTMLDialogElement.prototype
  const original = { showModal: prototype.showModal, close: prototype.close }
  Object.assign(prototype, { showModal: vi.fn(), close: vi.fn() })
  try {
    await act(async () => root.render(createElement(ConfirmHost)))
    let decision!: Promise<boolean>
    await act(async () => { decision = confirmVideoBatch(shots, [], prices) })
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('确认生成 3 镜')
    expect(document.activeElement?.textContent).toContain('取消')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(await decision).toBe(false)
    expect(document.querySelector('dialog')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    Object.assign(prototype, original)
    vi.unstubAllGlobals()
  }
})
it('fails closed when the confirmation host is absent', async()=>{
  expect(await confirmVideoBatch(shots, [], prices)).toBe(false)
})
