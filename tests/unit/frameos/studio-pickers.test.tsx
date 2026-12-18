// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { FosMaterialLibrary } from '@/components/frameos/views/FosMaterialLibrary'
import { installStudioPickers } from '@/components/ui/StudioPickers'

const api = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-fetch', () => ({ apiFetch: api }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'a', name: 'Ann', role: 'admin' } } }) }))
vi.mock('@/components/frameos/works/fetch-all-projects', () => ({ fetchAllProjectOptions: async () => [] }))
vi.mock('@/components/frameos/ProjectDownloadDirectory', () => ({ ProjectDownloadDirectory: () => null }))
vi.mock('@/components/media/MediaImage', () => ({ MediaImage: () => null }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

it('selects a role image in place and opens its actual voice editor without saving', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const person = { id: 'c', title: '云舒', url: '/test.jpg', status: 'ready', projectId: 'personal', type: 'image', createdAt: new Date().toISOString(), metadata: { assetCategory: 'character' } }
  api.mockImplementation(async (url: string) => Response.json({ projects: [], materials: url.includes('category=character') ? [person] : [] }))
  const wait = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
  try {
    await act(async () => root.render(<FosMaterialLibrary />))
    await wait()
    await act(async () => host.querySelector<HTMLButtonElement>('.fml-heading button')!.click())
    await wait()
    expect(document.body.textContent).toContain('选择要设置音色的角色')
    expect(api.mock.calls.some(([url]) => url.includes('type=image') && url.includes('category=character'))).toBe(true)
    await act(async () => document.querySelector<HTMLButtonElement>('.material-picker-card button')!.click())
    expect(document.querySelector('[aria-label="设置角色音色 云舒"]')).toBeTruthy()
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭角色音色"]')!.click())
    expect(api.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
  } finally { await act(async () => root.unmount()) }
})

it('searches a controlled select, respects disabled options and submits exactly one change', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const changed = vi.fn()
  const uninstall = installStudioPickers()
  function Filter() {
    const [value, set] = useState('')
    return <select aria-label="创建人" value={value} onChange={e => { changed(e.target.value); set(e.target.value) }}>
      <option value="">全部</option><option disabled>陈一</option><option value="2">陈二</option>
    </select>
  }
  try {
    await act(async () => root.render(<Filter />))
    const select = host.querySelector('select')!
    select.click()
    const search = document.querySelector<HTMLInputElement>('.studio-choice input')!
    search.value = '陈'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(2)
    await act(async () => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(changed.mock.calls).toEqual([['2']])
    expect(select.value).toBe('2')
    select.click()
    document.querySelector('.studio-choice input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.querySelector('.studio-choice')).toBeNull()
    expect(document.activeElement).toBe(select)
    select.multiple = true
    select.click()
    expect(document.querySelector('.studio-choice')).toBeNull()
  } finally { uninstall(); await act(async () => root.unmount()); host.remove() }
})
