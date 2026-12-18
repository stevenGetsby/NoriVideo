'use client'

import { useCallback, useEffect, useState } from 'react'

export type NoriThemePreference = 'dark' | 'orange' | 'light' | 'system'
export type NoriResolvedTheme = 'dark' | 'light'

type ThemeSwitchOrigin = { clientX: number; clientY: number; currentTarget: HTMLElement }
const THEME_REVEAL_DURATION_MS = 380
const THEME_REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

let activeThemeTransition: ViewTransition | undefined
let activeThemeAnimation: Animation | undefined
let themeSwitchSequence = 0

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
  useEffect(() => {
    const root = document.documentElement
    const sync = () => {
      const pref = root.dataset.noriThemePref
      setPreferenceState(pref === 'light' || pref === 'system' || pref === 'orange' ? pref : 'dark')
      setResolved(root.dataset.noriTheme === 'light' ? 'light' : 'dark')
    }
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['data-nori-theme', 'data-nori-theme-pref'] })
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const change = () => { if (root.dataset.noriThemePref === 'system') root.dataset.noriTheme = systemTheme() }
    media.addEventListener('change', change)
    sync()
    return () => { observer.disconnect(); media.removeEventListener('change', change) }
  }, [])
  const setPreference = useCallback((next: NoriThemePreference, origin?: ThemeSwitchOrigin) => {
    const root = document.documentElement
    const sequence = ++themeSwitchSequence
    const nextTheme = next === 'system' ? systemTheme() : next === 'orange' ? 'dark' : next
    const update = () => {
      if (sequence !== themeSwitchSequence) return
      applyNoriTheme(next)
      setPreferenceState(next)
      setResolved(root.dataset.noriTheme === 'light' ? 'light' : 'dark')
    }
    if (!origin || !document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      activeThemeAnimation?.cancel()
      activeThemeAnimation = undefined
      activeThemeTransition?.skipTransition()
      update()
      return
    }
    if (root.dataset.noriTheme === nextTheme && !activeThemeTransition) {
      update()
      return
    }
    const rect = origin.clientX === 0 && origin.clientY === 0 ? origin.currentTarget.getBoundingClientRect() : null
    const x = Math.round(rect ? rect.left + rect.width / 2 : origin.clientX)
    const y = Math.round(rect ? rect.top + rect.height / 2 : origin.clientY)
    const radius = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)))
    activeThemeAnimation?.cancel()
    activeThemeAnimation = undefined
    activeThemeTransition?.skipTransition()
    const transition = document.startViewTransition(() => {
      if (sequence !== themeSwitchSequence) return
      root.classList.add('nori-theme-switching')
      update()
    })
    activeThemeTransition = transition
    const cleanup = () => {
      if (activeThemeTransition !== transition) return
      activeThemeAnimation = undefined
      activeThemeTransition = undefined
      root.classList.remove('nori-theme-switching')
    }
    void transition.ready.then(() => {
      if (sequence !== themeSwitchSequence || typeof root.animate !== 'function') return
      // Drive concrete pixel coordinates via WAAPI so Chromium/WebKit promote
      // the clip-path reveal directly to the GPU compositor at native refresh rate.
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
    }, () => undefined)
    void transition.finished.then(cleanup, cleanup)
  }, [])
  return { preference, resolved, setPreference }
}
