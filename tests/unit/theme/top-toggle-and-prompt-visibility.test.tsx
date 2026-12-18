// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoriThemeToggle } from '@/components/theme/NoriThemeToggle'

function readRepo(rel: string) {
  return readFileSync(path.join(process.cwd(), rel), 'utf8')
}

describe('Top header theme switcher & light-mode MentionPromptEditor visibility', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    document.documentElement.dataset.noriTheme = 'dark'
    document.documentElement.dataset.noriThemePref = 'dark'
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    })
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    host.remove()
    delete document.documentElement.dataset.noriTheme
    delete document.documentElement.dataset.noriThemePref
  })

  it('switches between light and dark themes cleanly from the header toggle', () => {
    act(() => root.render(<NoriThemeToggle />))
    const lightBtn = host.querySelector<HTMLButtonElement>('[data-testid="nori-theme-toggle-light"]')
    const darkBtn = host.querySelector<HTMLButtonElement>('[data-testid="nori-theme-toggle-dark"]')
    expect(lightBtn).not.toBeNull()
    expect(darkBtn).not.toBeNull()
    expect(darkBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(lightBtn?.getAttribute('aria-pressed')).toBe('false')

    act(() => lightBtn?.click())
    expect(document.documentElement.dataset.noriTheme).toBe('light')
    expect(document.documentElement.dataset.noriThemePref).toBe('light')
    expect(lightBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(darkBtn?.getAttribute('aria-pressed')).toBe('false')

    act(() => darkBtn?.click())
    expect(document.documentElement.dataset.noriTheme).toBe('dark')
    expect(document.documentElement.dataset.noriThemePref).toBe('dark')
    expect(darkBtn?.getAttribute('aria-pressed')).toBe('true')
  })

  it('alternates nights across remounts and ignores repeated clicks on the active mode', () => {
    window.localStorage.setItem('nori.lastNightPalette', 'orange')
    act(() => root.render(<NoriThemeToggle />))
    const click = (mode: string) => act(() => host.querySelector<HTMLButtonElement>(`[data-theme-mode="${mode}"]`)!.click())
    expect(host.querySelectorAll('button')).toHaveLength(2)
    for (const night of ['dark', 'orange', 'dark']) {
      click('light')
      click('light')
      expect(document.documentElement.dataset.noriTheme).toBe('light')
      act(() => root.render(null))
      act(() => root.render(<NoriThemeToggle />))
      click('dark')
      click('dark')
      expect(document.documentElement.dataset.noriTheme).toBe('dark')
      expect(document.documentElement.dataset.noriThemePref).toBe(night)
      expect(window.localStorage.getItem('nori.lastNightPalette')).toBe(night)
    }
    expect(host.querySelectorAll('[aria-pressed=true]')).toHaveLength(1)
  })

  it('mounts NoriThemeToggle in both FosHeader and PlatformAdminShell top bars', () => {
    const fosShell = readRepo('src/components/frameos/FosShell.tsx')
    const fosHeaderBlock = fosShell.slice(fosShell.indexOf('export function FosHeader'), fosShell.indexOf('function NavLink'))
    expect(fosHeaderBlock).toContain('<NoriThemeToggle')
    const togglePos = fosHeaderBlock.indexOf('<NoriThemeToggle')
    const balancePos = fosHeaderBlock.indexOf('<BalancePill')
    expect(togglePos).toBeGreaterThan(-1)
    expect(balancePos).toBeGreaterThan(-1)
    expect(togglePos).toBeGreaterThan(balancePos)

    const adminShell = readRepo('src/components/admin/PlatformAdminShell.tsx')
    const adminHeaderBlock = adminShell.slice(adminShell.indexOf('<header className="nori-admin-header">'), adminShell.indexOf('</header>'))
    expect(adminHeaderBlock).toContain('<NoriThemeToggle')
  })

  it('keeps MentionPromptEditor textarea transparent over its highlight layer in Paper v2 light mode', () => {
    const frameos = readRepo('src/styles/frameos-replica.css')
    expect(frameos).toContain('.fos-textarea:not(.mention-prompt-textarea)')
    expect(frameos).toContain('.mention-prompt-editor-layer > .fos-textarea.mention-prompt-textarea--highlighted')
    expect(frameos).not.toContain('html[data-nori-theme="light"] :is(.fos-app, .fos-viewport-theme, .nori-admin):not(.nori-force-dark) :is(.fos-input, .fos-textarea,')

    const batchCss = readRepo('src/components/batch-workflow/batch-workflow.css')
    expect(batchCss).not.toContain('html[data-theme="light"] .wf-shot-prompt-wrap')
    expect(batchCss).toContain('html[data-nori-theme="light"] .wf-shot-prompt-wrap .mention-prompt-highlight__asset')

    const canvasCss = readRepo('src/features/canvas/canvas.css')
    expect(canvasCss).toContain('.nori-canvas-video-edit-mention-editor .mention-prompt-textarea--highlighted')
    expect(canvasCss).toContain('html[data-nori-theme="light"] .nori-canvas-generator-prompt .fos-textarea.mention-prompt-textarea--highlighted')
  })

  it('keeps S2 script reference and rewrite editor panes visually aligned in Paper v2 light mode', () => {
    const batchCss = readRepo('src/components/batch-workflow/batch-workflow.css')
    expect(batchCss).not.toContain('html[data-theme="light"]')
    expect(batchCss).toContain('html[data-nori-theme="light"] .wf-s2-script-ref-box,\nhtml[data-nori-theme="light"] .wf-s2-script-editor-frame')
    expect(batchCss).toContain('html[data-nori-theme="light"] .wf-s2-pane.is-original,\nhtml[data-nori-theme="light"] .wf-s2-pane.is-rewritten')
  })

  it('drives day/night view transitions with high-FPS GPU WAAPI clip-path and no steps() throttling', async () => {
    const themeCss = readRepo('src/styles/theme.css')
    expect(themeCss).not.toMatch(/steps\s*\(/)
    expect(themeCss).not.toContain('html[data-nori-theme="light"] :not(.nori-force-dark):not(.nori-force-dark *)')
    expect(themeCss).toContain('html.nori-theme-switching::view-transition-group(root)')
    expect(themeCss).toContain('html.nori-theme-switching::view-transition-image-pair(root)')
    expect(themeCss).toContain('isolation: auto;')
    expect(themeCss).toContain('overflow: clip;')
    expect(themeCss).toContain('z-index: 0;')
    expect(themeCss).toContain('will-change: clip-path;')

    const forceDarkStart = themeCss.indexOf('\n.nori-force-dark, html[data-nori-theme="light"] .nori-force-dark {')
    expect(forceDarkStart).toBeGreaterThan(-1)
    const forceDarkBlock = themeCss.slice(forceDarkStart, themeCss.indexOf('}', forceDarkStart) + 1)
    expect(forceDarkBlock).toContain('--fos-success: #34d399;')
    expect(forceDarkBlock).toContain('--fos-warning: #fbbf24;')
    expect(forceDarkBlock).toContain('--fos-danger: #ef4444;')
    expect(forceDarkBlock).toContain('--fos-danger-text: #ff8589;')
    expect(forceDarkBlock).toContain('--fos-info: #38bdf8;')
    expect(forceDarkBlock).toContain('--fos-info-soft: rgba(56, 189, 248, 0.14);')

    let resolveReady!: () => void
    let resolveFinished!: () => void
    const cancelMock = vi.fn()
    const animateMock = vi.fn(() => ({ cancel: cancelMock }))
    const skipMock = vi.fn()
    const startViewTransitionMock = vi.fn((cb: () => void) => {
      cb()
      return {
        ready: new Promise<void>((r) => { resolveReady = r }),
        finished: new Promise<void>((r) => { resolveFinished = r }),
        updateCallbackDone: Promise.resolve(),
        skipTransition: skipMock,
      }
    })
    const origStartVT = (document as unknown as Record<string, unknown>).startViewTransition
    const origAnimate = document.documentElement.animate
    Object.defineProperty(document, 'startViewTransition', { configurable: true, writable: true, value: startViewTransitionMock })
    Object.defineProperty(document.documentElement, 'animate', { configurable: true, writable: true, value: animateMock })
    try {
      act(() => root.render(<NoriThemeToggle />))
      const lightBtn = host.querySelector<HTMLButtonElement>('[data-testid="nori-theme-toggle-light"]')!
      act(() => {
        lightBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 1200, clientY: 28 }))
      })
      expect(startViewTransitionMock).toHaveBeenCalledTimes(1)
      expect(document.documentElement.classList.contains('nori-theme-switching')).toBe(true)
      expect(document.documentElement.style.getPropertyValue('--nori-theme-switch-center')).toBe('')
      await act(async () => {
        resolveReady()
        await Promise.resolve()
      })
      expect(animateMock).toHaveBeenCalledWith(
        {
          clipPath: [
            'circle(0px at 1200px 28px)',
            expect.stringMatching(/^circle\(\d+px at 1200px 28px\)$/),
          ],
        },
        expect.objectContaining({
          duration: 380,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'both',
          pseudoElement: '::view-transition-new(root)',
        }),
      )
      await act(async () => {
        resolveFinished()
        await Promise.resolve()
      })
      expect(document.documentElement.classList.contains('nori-theme-switching')).toBe(false)
    } finally {
      Object.defineProperty(document, 'startViewTransition', { configurable: true, writable: true, value: origStartVT })
      Object.defineProperty(document.documentElement, 'animate', { configurable: true, writable: true, value: origAnimate })
    }
  })

  it('cancels an in-flight view transition cleanly on rapid toggle without leaking nori-theme-switching', async () => {
    const transitions: Array<{
      resolveReady: () => void
      resolveFinished: () => void
      skipTransition: ReturnType<typeof vi.fn>
    }> = []
    const cancelMocks: Array<ReturnType<typeof vi.fn>> = []
    const animateMock = vi.fn(() => {
      const cancel = vi.fn()
      cancelMocks.push(cancel)
      return { cancel }
    })
    const startViewTransitionMock = vi.fn((cb: () => void) => {
      cb()
      let resolveReady!: () => void
      let resolveFinished!: () => void
      const skipTransition = vi.fn()
      const ready = new Promise<void>((r) => { resolveReady = r })
      const finished = new Promise<void>((r) => { resolveFinished = r })
      transitions.push({ resolveReady, resolveFinished, skipTransition })
      return { ready, finished, updateCallbackDone: Promise.resolve(), skipTransition }
    })
    const origStartVT = (document as unknown as Record<string, unknown>).startViewTransition
    const origAnimate = document.documentElement.animate
    Object.defineProperty(document, 'startViewTransition', { configurable: true, writable: true, value: startViewTransitionMock })
    Object.defineProperty(document.documentElement, 'animate', { configurable: true, writable: true, value: animateMock })
    try {
      act(() => root.render(<NoriThemeToggle />))
      const lightBtn = host.querySelector<HTMLButtonElement>('[data-testid="nori-theme-toggle-light"]')!
      const darkBtn = host.querySelector<HTMLButtonElement>('[data-testid="nori-theme-toggle-dark"]')!

      act(() => {
        lightBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 1180, clientY: 24 }))
      })
      await act(async () => {
        transitions[0].resolveReady()
        await Promise.resolve()
      })
      expect(animateMock).toHaveBeenCalledTimes(1)

      // Rapidly switch back to dark while the first transition is still mid-flight.
      act(() => {
        darkBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 1220, clientY: 24 }))
      })
      expect(cancelMocks[0]).toHaveBeenCalledTimes(1)
      expect(transitions[0].skipTransition).toHaveBeenCalledTimes(1)
      expect(startViewTransitionMock).toHaveBeenCalledTimes(2)
      expect(document.documentElement.classList.contains('nori-theme-switching')).toBe(true)

      // Settling the superseded first transition must NOT strip the class from the active second transition.
      await act(async () => {
        transitions[0].resolveFinished()
        await Promise.resolve()
      })
      expect(document.documentElement.classList.contains('nori-theme-switching')).toBe(true)

      await act(async () => {
        transitions[1].resolveReady()
        await Promise.resolve()
      })
      expect(animateMock).toHaveBeenCalledTimes(2)
      expect(animateMock).toHaveBeenLastCalledWith(
        {
          clipPath: [
            'circle(0px at 1220px 24px)',
            expect.stringMatching(/^circle\(\d+px at 1220px 24px\)$/),
          ],
        },
        expect.objectContaining({
          duration: 380,
          pseudoElement: '::view-transition-new(root)',
        }),
      )

      await act(async () => {
        transitions[1].resolveFinished()
        await Promise.resolve()
      })
      expect(document.documentElement.classList.contains('nori-theme-switching')).toBe(false)
    } finally {
      Object.defineProperty(document, 'startViewTransition', { configurable: true, writable: true, value: origStartVT })
      Object.defineProperty(document.documentElement, 'animate', { configurable: true, writable: true, value: origAnimate })
    }
  })
})
