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
    expect(host.querySelectorAll('.work-cover-art')).toHaveLength(3)
    expect(host.querySelector('img[src="/bad"],img[src="/shared"]')).toBeNull()
  })
})
