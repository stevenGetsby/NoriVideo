// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveCoverPixelProfile } from '@/components/frameos/works/CoverPixels'
import { CoverTile, ShotCover } from '@/components/frameos/works/ProjectCovers'
import { WorkCover } from '@/components/frameos/works/WorkCover'
import type { WorkProject, WorkSummary } from '@/components/frameos/works/types'

vi.mock('next/image', () => ({
  default: ({ src }: { src: string }) => <img alt="" src={src} />,
}))

describe('CoverPixels', () => {
  let host: HTMLDivElement
  let root: Root
  let rects: Array<{ x: number; y: number; s: number; alpha: number; fill: string }>
  let clears: number
  let rafQueue: Map<number, FrameRequestCallback>
  let rafId: number
  let now: number
  let reducedMotion = false

  const sampleProject: WorkProject = {
    id: 'p-1',
    name: '长安夜行',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    coverImageUrl: '/covers/night.jpg',
  }

  const sampleWork: WorkSummary = {
    id: 'w-1',
    name: '短片集',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    projectCount: 1,
    projects: [sampleProject],
  }

  const flushFrame = (timeMs: number) => {
    now = timeMs
    const callbacks = Array.from(rafQueue.entries())
    rafQueue.clear()
    for (const [, cb] of callbacks) cb(timeMs)
  }

  beforeEach(() => {
    rects = []
    clears = 0
    rafQueue = new Map()
    rafId = 0
    now = 1000
    reducedMotion = false

    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      const id = ++rafId
      rafQueue.set(id, cb)
      return id
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      rafQueue.delete(id)
    })
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    const ctxStub = {
      globalAlpha: 1,
      fillStyle: '#000',
      setTransform: vi.fn(),
      clearRect: vi.fn(() => {
        clears += 1
      }),
      fillRect: vi.fn(function (this: { globalAlpha: number; fillStyle: string }, x: number, y: number, w: number) {
        rects.push({ x, y, s: w, alpha: this.globalAlpha, fill: this.fillStyle })
      }),
    }
    const getContext = (kind: string) => kind === '2d' ? ctxStub : null
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      getContext as HTMLCanvasElement['getContext'],
    )

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })

  it('adapts pixel palette and contrast for orange, dark and light themes across photo and gray covers', () => {
    const html = document.documentElement
    html.setAttribute('data-nori-theme', 'dark')
    html.setAttribute('data-nori-theme-pref', 'orange')
    expect(resolveCoverPixelProfile(html, false).cols[0]).toBe('#F97316')

    html.setAttribute('data-nori-theme-pref', 'dark')
    expect(resolveCoverPixelProfile(html, true).cols[0]).toBe('#3B82F6')

    html.setAttribute('data-nori-theme', 'light')
    const lightGray = resolveCoverPixelProfile(html, false)
    const lightImg = resolveCoverPixelProfile(html, true)
    expect(lightGray.cols[0]).toBe('#1D4ED8')
    expect(lightImg.cols).toContain('#EFF6FF')
    expect(lightImg.spot).toBeGreaterThan(lightGray.spot)
  })

  it('lights up a dot-matrix wave from mouse entry, spotlights cursor proximity and fades out on leave', () => {
    document.documentElement.setAttribute('data-nori-theme', 'dark')
    document.documentElement.setAttribute('data-nori-theme-pref', 'orange')

    act(() => {
      root.render(
        <div className="sg-entry">
          <button type="button" className="sg-card">
            <WorkCover project={sampleProject} />
          </button>
        </div>,
      )
    })

    const cover = host.querySelector<HTMLElement>('.work-cover')!
    const entry = host.querySelector<HTMLElement>('.sg-entry')!
    vi.spyOn(cover, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 240,
      bottom: 130,
      width: 240,
      height: 130,
      toJSON: () => ({}),
    })

    // Touch pointers should not trigger hover lights
    entry.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch', clientX: 40, clientY: 40 }))
    expect(rafQueue.size).toBe(0)

    // Mouse enters near top-left (32, 32)
    entry.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse', clientX: 32, clientY: 32 }))
    expect(rafQueue.size).toBe(1)

    rects = []
    flushFrame(1120)
    const earlyCount = rects.length
    expect(earlyCount).toBeGreaterThan(0)
    expect(rects.some((r) => r.s === 3)).toBe(true)

    // After full 540ms wave expansion, distant pixels are also lit
    rects = []
    entry.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 180, clientY: 80 }))
    flushFrame(1560)
    expect(rects.length).toBeGreaterThan(earlyCount)
    const hotDots = rects.filter((r) => r.s === 3)
    expect(hotDots.length).toBeGreaterThan(0)
    expect(hotDots.every((r) => Math.hypot(r.x + 1.5 - 180, r.y + 1.5 - 80) < 64)).toBe(true)

    // Mouse leaves: fades out over 260ms and stops scheduling frames
    entry.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
    rects = []
    flushFrame(1690) // halfway through 260ms fade
    expect(rects.length).toBeGreaterThan(0)

    rects = []
    const clearsBeforeEnd = clears
    flushFrame(1900) // past 260ms fade
    expect(rects).toHaveLength(0)
    expect(clears).toBeGreaterThan(clearsBeforeEnd)
    expect(rafQueue.size).toBe(0)
  })

  it('mounts pixel canvas on ShotCover and full CoverTile, but skips compact/mini thumbnails and reduced motion', () => {
    act(() => {
      root.render(
        <div>
          <WorkCover project={sampleProject} compact />
          <CoverTile work={sampleWork} mini />
          <CoverTile work={sampleWork} />
          <ShotCover shot={{ ...sampleProject, coverImageUrl: null }} />
        </div>,
      )
    })
    expect(host.querySelectorAll('.lm-cover-px')).toHaveLength(2)

    reducedMotion = true
    act(() => {
      root.render(<WorkCover project={sampleProject} />)
    })
    const cover = host.querySelector<HTMLElement>('.work-cover')!
    cover.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse', clientX: 20, clientY: 20 }))
    expect(rafQueue.size).toBe(0)
  })
})
