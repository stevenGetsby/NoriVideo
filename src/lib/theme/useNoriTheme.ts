'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type NoriThemePreference = 'dark' | 'orange' | 'light' | 'system'
export type NoriResolvedTheme = 'dark' | 'light'

type ThemeSwitchOrigin = { clientX: number; clientY: number; currentTarget: HTMLElement }
const THEME_REVEAL_DURATION_MS = 380
const THEME_REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

let activeThemeTransition: ViewTransition | undefined
let activeThemeAnimation: Animation | undefined
let themeSwitchSequence = 0

function cancelActiveThemeTransition(root?: HTMLElement) {
  const animation = activeThemeAnimation
  const transition = activeThemeTransition
  activeThemeAnimation = undefined
  activeThemeTransition = undefined
  if (animation) {
    try { animation.cancel() } catch { /* Ignore already-finished animations. */ }
  }
  if (transition) {
    try { transition.skipTransition() } catch { /* Ignore already-finished transitions. */ }
  }
  root?.classList.remove('nori-theme-switching')
}

export function systemTheme(): NoriResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function applyNoriTheme(preference: NoriThemePreference) {
  const root = document.documentElement
  const resolved = preference === 'system' ? systemTheme() : preference === 'orange' ? 'dark' : preference
  if (root.dataset.noriThemePref !== preference) root.dataset.noriThemePref = preference
  if (root.dataset.noriTheme !== resolved) root.dataset.noriTheme = resolved
  document.cookie = `nori-theme=${preference}; Path=/; Max-Age=31536000; SameSite=Lax`
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => { meta.content = resolved === 'light' ? '#f3f6fa' : preference === 'orange' ? '#151413' : '#11161e' })
}

export function useNoriTheme() {
  const [preference, setPreferenceState] = useState<NoriThemePreference>('dark')
  const [resolved, setResolved] = useState<NoriResolvedTheme>('dark')
  const stateRef = useRef<{ preference: NoriThemePreference; resolved: NoriResolvedTheme }>({
    preference: 'dark',
    resolved: 'dark',
  })

  const commitState = useCallback((nextPref: NoriThemePreference, nextResolved: NoriResolvedTheme) => {
    if (stateRef.current.preference !== nextPref) {
      stateRef.current.preference = nextPref
      setPreferenceState(nextPref)
    }
    if (stateRef.current.resolved !== nextResolved) {
      stateRef.current.resolved = nextResolved
      setResolved(nextResolved)
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const sync = () => {
      const pref = root.dataset.noriThemePref
      const nextPref: NoriThemePreference = pref === 'light' || pref === 'system' || pref === 'orange' ? pref : 'dark'
      const nextResolved: NoriResolvedTheme = root.dataset.noriTheme === 'light' ? 'light' : 'dark'
      commitState(nextPref, nextResolved)
    }
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['data-nori-theme', 'data-nori-theme-pref'] })
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const change = () => { if (root.dataset.noriThemePref === 'system') root.dataset.noriTheme = systemTheme() }
    media.addEventListener('change', change)
    sync()
    return () => { observer.disconnect(); media.removeEventListener('change', change) }
  }, [commitState])

  const setPreference = useCallback((next: NoriThemePreference, origin?: ThemeSwitchOrigin) => {
    const root = document.documentElement
    const sequence = ++themeSwitchSequence
    const nextTheme: NoriResolvedTheme = next === 'system' ? systemTheme() : next === 'orange' ? 'dark' : next
    const update = () => {
      if (sequence !== themeSwitchSequence) return
      applyNoriTheme(next)
      commitState(next, root.dataset.noriTheme === 'light' ? 'light' : 'dark')
    }
    if (
      !origin ||
      !document.startViewTransition ||
      typeof root.animate !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      cancelActiveThemeTransition(root)
      update()
      return
    }
    if (root.dataset.noriTheme === nextTheme) {
      cancelActiveThemeTransition(root)
      update()
      return
    }
    const rect = origin.clientX === 0 && origin.clientY === 0 ? origin.currentTarget.getBoundingClientRect() : null
    const x = Math.round(rect ? rect.left + rect.width / 2 : origin.clientX)
    const y = Math.round(rect ? rect.top + rect.height / 2 : origin.clientY)
    const radius = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x, 0), Math.max(y, window.innerHeight - y, 0)))
    cancelActiveThemeTransition(root)
    let transition: ViewTransition
    try {
      transition = document.startViewTransition(() => {
        if (sequence !== themeSwitchSequence) return
        root.classList.add('nori-theme-switching')
        update()
      })
    } catch {
      root.classList.remove('nori-theme-switching')
      update()
      return
    }
    activeThemeTransition = transition
    const cleanup = () => {
      if (activeThemeTransition !== transition) return
      activeThemeAnimation = undefined
      activeThemeTransition = undefined
      root.classList.remove('nori-theme-switching')
    }
    void transition.ready.then(() => {
      if (sequence !== themeSwitchSequence || activeThemeTransition !== transition) return
      // Drive concrete pixel coordinates via WAAPI so Chromium/WebKit promote
      // the clip-path reveal directly to the GPU compositor at native refresh rate.
      try {
        activeThemeAnimation = root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: THEME_REVEAL_DURATION_MS,
            easing: THEME_REVEAL_EASING,
            fill: 'both',
            pseudoElement: '::view-transition-new(root)',
          },
        )
      } catch {
        try { transition.skipTransition() } catch { /* Ignore */ }
        cleanup()
      }
    }, () => undefined)
    void transition.finished.then(cleanup, cleanup)
  }, [commitState])
  return { preference, resolved, setPreference }
}
