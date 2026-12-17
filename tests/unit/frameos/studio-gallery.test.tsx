// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StudioGallery } from '@/components/frameos/StudioGallery'

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } } }) }))
vi.mock('next/image', () => ({
  default: ({ src, onError }: { src: string; onError: () => void }) => <img alt="" src={src} onError={onError} />,
}))

describe('Studio gallery', () => {
  let host: HTMLDivElement
  let root: Root
  const open = vi.fn()
  const entries = [
    {
      id: 'a',
      name: '甲',
      createdById: 'me',
      updatedAt: '2026-01-01',
      coverImageUrl: '/bad',
      fallbackUrl: '/shared',
    },
    { id: 'b', name: '乙', createdById: 'another', updatedAt: '2026-01-03' },
    { id: 'c', name: '丙', updatedAt: '2026-01-02' },
  ]
  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() =>
      root.render(<StudioGallery entries={entries} noun="画布" title="无限画布" onOpen={open} loading={false} />),
    )
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.clearAllMocks()
  })
  it.each(['画布', '工作流'] as const)('keeps %s management separate from opening a card', async noun => {
    const mutate = vi.fn(async () => {})
    const subject = noun === '画布' ? '作品' : '批次'
    const rows = [{ ...entries[0], canRename: true, canDelete: true }, entries[1]]
    act(() => root.render(<StudioGallery entries={rows} noun={noun} title={noun} onOpen={open} loading={false} mutate={mutate} />))
    expect(host.querySelectorAll('.sg-more')).toHaveLength(1)
    const select = (label: string) => {
      click('.sg-more')
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')).find(el => el.textContent === label + subject)
      act(() => button!.click())
    }
    select('删除')
    expect(host.querySelector('dialog')?.textContent).toContain(noun === '画布' ? '15 天' : '工作流回收站')
    click('dialog footer button')
    expect(mutate).not.toHaveBeenCalled()
    select('重命名')
    host.querySelector<HTMLInputElement>('dialog input')!.value = '  新标题  '
    await act(async () => { host.querySelector<HTMLButtonElement>('.sg-save')!.click() })
    expect(mutate).toHaveBeenCalledWith('a', '新标题')
    select('删除')
    await act(async () => { host.querySelector<HTMLButtonElement>('.sg-remove')!.click() })
    expect(mutate).toHaveBeenCalledWith('a', null)
    expect(open).not.toHaveBeenCalled()
  })
  it.each(['画布','工作流'] as const)('shows an actionable empty %s only once loaded', noun => {
    const create = vi.fn()
    const props = { entries: [], noun, title: noun, onOpen: open, create }
    act(() => root.render(<StudioGallery {...props} loading />))
    expect(host.querySelector('.sg-empty button')).toBeNull()
    act(() => root.render(<StudioGallery {...props} loading={false} />))
    expect(host.querySelector('.sg-empty strong')?.textContent).toBe(`还没有${noun}`)
    click('.sg-empty button')
    expect(create).toHaveBeenCalledOnce()
    click('.sg-tabs button:last-child')
    expect(host.querySelector('.sg-empty strong')?.textContent).toBe(`暂无共享${noun}`)
    expect(host.querySelector('.sg-empty button')).toBeNull()
    act(() => root.render(<StudioGallery {...props} loading={false} create={undefined} empty={<p>等待分配</p>} />))
    expect(host.querySelector('.sg-empty')?.textContent).toBe('等待分配')
    expect(host.querySelector('button.sg-add')).toBeNull()
  })
  const titles = () => Array.from(host.querySelectorAll('.sg-card strong'), (x) => x.textContent)
  const click = (selector: string) => act(() => host.querySelector<HTMLButtonElement>(selector)!.click())
  it('orders by update, excludes unknown owners from both scopes and opens the original id', () => {
    expect(titles()).toEqual(['乙', '丙', '甲'])
    click('.sg-tabs button:nth-child(2)')
    expect(titles()).toEqual(['甲'])
    click('.sg-tabs button:nth-child(3)')
    expect(titles()).toEqual(['乙'])
    click('.sg-card')
    expect(open).toHaveBeenCalledWith('b')
    expect(host.querySelector('.sg-add')).toBeNull()
  })
  it('falls back to the assigned shared image and then generated artwork without retrying forever', () => {
    const fail = (src: string) =>
      act(() => {
        host.querySelector(`img[src="${src}"]`)!.dispatchEvent(new Event('error'))
      })
    fail('/bad')
    fail('/shared')
    expect(host.querySelectorAll('.lm-gray-cover')).toHaveLength(3)
    expect(host.querySelector('img[src="/bad"],img[src="/shared"]')).toBeNull()
  })
})
