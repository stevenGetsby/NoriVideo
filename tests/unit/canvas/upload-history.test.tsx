// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { CanvasHistoryDialog } from '@/features/canvas/components/CanvasDialogs'
import { CanvasAssets } from '@/features/canvas/components/CanvasAssets'
import type { CanvasFlowNode } from '@/features/canvas/editor-types'

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }))
vi.mock('@/components/frameos/ViewportDialogLayer', () => ({ ViewportDialogLayer: ({ children }: {children: ReactNode}) => children }))
vi.mock('@/components/frameos/materials/fetch-all-materials', () => ({ fetchAllFrameosMaterials: async () => [] }))
vi.mock('@/lib/api-fetch', () => ({ apiFetch: async () => ({ ok: true, json: async () => ({ modelDisplayNames: { 'team::example': '示例模型' } }) }) }))

it('ignores file chooser cancellation but closes on dialog cancellation', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const close = vi.fn(), regular = vi.fn()
  await act(async () => {
    root.render(<CanvasAssets request={{ toolbar: true }} projectId="p" canvasId="c" nodes={[]} regular={regular} complete={vi.fn()} close={close} />)
  })
  act(() => { host.querySelector<HTMLButtonElement>('.av-menu button')!.click() })
  const files = host.querySelectorAll('input[type=file]')
  expect(files.length).toBe(3)
  for (const file of files) file.dispatchEvent(new Event('cancel', { bubbles: true }))
  expect(regular).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }))
  expect(close).toHaveBeenCalledOnce()
  act(() => root.unmount())
  host.remove()
})

it('maps historical aliases, keeps restore in the header and collapses prompts on version change', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const history = ['team::example', 'team::removed'].map((modelKey, i) => ({ id: String(i), modelKey, status: 'ready', text: `Text ${i}`, prompt: `Prompt ${i}`, createdAt: '2026-01-01T00:00:00Z' }))
  const node = { id: 'n', type: 'text', data: { history, text: 'Text 0' } } as CanvasFlowNode
  await act(async () => {
    root.render(<CanvasHistoryDialog node={node} projectId="p" onUse={vi.fn()} onClose={vi.fn()} />)
  })
  expect(host.querySelector('.canvas-history-header .canvas-history-restore')).toBeTruthy()
  expect(host.querySelector('.canvas-history-parameters')?.textContent).toContain('示例模型')
  expect(host.querySelector('.canvas-history-prompt')).toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('.history-prompt-toggle')!.click())
  expect(host.querySelector('.canvas-history-prompt')?.textContent).toBe('Prompt 0')
  act(() => host.querySelector<HTMLButtonElement>('.canvas-history-versions button:last-child')!.click())
  expect(host.querySelector('.canvas-history-prompt')).toBeNull()
  expect(host.textContent).not.toContain('team::')
  expect(host.querySelector('.canvas-history-parameters')?.textContent).toContain('团队模型')
  act(() => root.unmount())
})
