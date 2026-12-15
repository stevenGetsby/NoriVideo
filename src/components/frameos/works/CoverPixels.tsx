'use client'

import { useEffect, useRef } from 'react'

type Dot = { x: number; y: number; c: number; ph: number; sp: number }

const PALETTES = {
  orange: ['#F97316', '#FDE047', '#FB923C', '#FFF7ED'],
  dark: ['#3B82F6', '#7DD3FC', '#60A5FA', '#EFF6FF'],
  lightImage: ['#2563EB', '#38BDF8', '#60A5FA', '#EFF6FF'],
  lightGray: ['#1D4ED8', '#2563EB', '#0284C7', '#3B82F6'],
} as const

function smooth(a: number, b: number, v: number) {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1)
  return t * t * (3 - 2 * t)
}

export function resolveCoverPixelProfile(root: HTMLElement, hasImage: boolean) {
  const light = root.getAttribute('data-nori-theme') === 'light'
  const orange = !light && root.getAttribute('data-nori-theme-pref') === 'orange'
  if (light) {
    return hasImage
      ? { cols: PALETTES.lightImage, base: 0.14, spot: 0.54, cap: 0.72 }
      : { cols: PALETTES.lightGray, base: 0.14, spot: 0.48, cap: 0.9 }
  }
  return {
    cols: orange ? PALETTES.orange : PALETTES.dark,
    base: hasImage ? 0.13 : 0.2,
    spot: hasImage ? 0.54 : 0.72,
    cap: hasImage ? 0.74 : 0.94,
  }
}

export function CoverPixels({ gap = 8, size = 2 }: { gap?: number; size?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const cv = canvasRef.current
    const cover = cv?.parentElement
    if (!cv || !cover || typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    if (window.matchMedia && !window.matchMedia('(any-hover: hover)').matches) return
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } }
    if (nav.connection?.saveData) return

    const ctx = cv.getContext('2d')
    if (!ctx) return

    const host =
      cover.closest<HTMLElement>('.sg-entry, .ps-tile, .works-project-card, .ps-shots > a') ?? cover

    const st = {
      on: false,
      raf: 0,
      w: 0,
      h: 0,
      r: 1,
      pts: null as Dot[] | null,
      t0: 0,
      tOff: 0,
      ox: 0,
      oy: 0,
      mx: -999,
      my: -999,
      cols: PALETTES.dark as readonly string[],
      base: 0.2,
      spot: 0.72,
      cap: 0.94,
    }

    const syncProfile = () => {
      const img = cover.querySelector<HTMLImageElement>('img:not([hidden])')
      const hasImg = Boolean(img)
      cv.dataset.blend = hasImg ? 'screen' : 'normal'
      const profile = resolveCoverPixelProfile(document.documentElement, hasImg)
      st.cols = profile.cols
      st.base = profile.base
      st.spot = profile.spot
      st.cap = profile.cap
    }

    const build = () => {
      const b = cover.getBoundingClientRect()
      const w = Math.round(b.width)
      const h = Math.round(b.height)
      const r = Math.min(window.devicePixelRatio || 1, 2)
      if (w <= 0 || h <= 0) return null
      if (st.w === w && st.h === h && st.r === r && st.pts) return b
      st.w = w
      st.h = h
      st.r = r
      cv.width = Math.round(w * r)
      cv.height = Math.round(h * r)
      const pts: Dot[] = []
      for (let y = gap / 2; y < h; y += gap) {
        for (let x = gap / 2; x < w; x += gap) {
          pts.push({
            x,
            y,
            c: (Math.random() * 4) | 0,
            ph: Math.random() * 6.283185,
            sp: 1.5 + Math.random() * 3.5,
          })
        }
      }
      st.pts = pts
      return b
    }

    const draw = (t: number) => {
      st.raf = 0
      if (!st.pts) return
      ctx.setTransform(st.r, 0, 0, st.r, 0, 0)
      ctx.clearRect(0, 0, st.w, st.h)

      const now = Math.max(0, t - st.t0)
      const reach = Math.max(
        Math.hypot(st.w, st.h),
        Math.hypot(Math.max(st.ox, st.w - st.ox), Math.max(st.oy, st.h - st.oy)),
      )
      const spread = st.on ? (now / 520) * reach : 0
      const fade = st.on ? 1 : 1 - Math.min(1, Math.max(0, t - st.tOff) / 260)

      if (!st.on && fade <= 0) {
        ctx.clearRect(0, 0, st.w, st.h)
        return
      }

      let alive = false
      for (let i = 0; i < st.pts.length; i++) {
        const p = st.pts[i]
        const d0 = Math.hypot(p.x - st.ox, p.y - st.oy)
        const show = st.on ? smooth(d0 - 40, d0, spread) : 1
        if (show <= 0.01) {
          alive = alive || st.on
          continue
        }
        const near = Math.max(0, 1 - Math.hypot(p.x - st.mx, p.y - st.my) / 150)
        const twinkle = 0.55 + 0.45 * Math.sin((t / 1000) * p.sp + p.ph)
        const a = show * fade * (st.base * twinkle + st.spot * near * near)
        if (a < 0.02) continue
        ctx.globalAlpha = Math.min(a, st.cap)
        ctx.fillStyle = st.cols[p.c]
        const s = size + (near > 0.6 ? 1 : 0)
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s)
        alive = true
      }

      if ((st.on || fade > 0) && (alive || st.on)) {
        st.raf = window.requestAnimationFrame(draw)
      } else if (!st.on) {
        ctx.clearRect(0, 0, st.w, st.h)
      }
    }

    const loop = () => {
      if (!st.raf) st.raf = window.requestAnimationFrame(draw)
    }

    const inModal = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest('dialog, [role="dialog"], [role="menu"]'))

    const stop = () => {
      if (!st.on) return
      st.on = false
      st.tOff = performance.now()
      loop()
    }

    const onEnter = (e: PointerEvent) => {
      if ((e.pointerType && e.pointerType !== 'mouse') || inModal(e.target)) return
      const b = build()
      if (!b) return
      syncProfile()
      st.on = true
      st.t0 = performance.now()
      st.ox = e.clientX - b.left
      st.oy = e.clientY - b.top
      st.mx = st.ox
      st.my = st.oy
      loop()
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return
      if (inModal(e.target)) {
        stop()
        return
      }
      if (!st.on) {
        onEnter(e)
        return
      }
      const b = cover.getBoundingClientRect()
      st.mx = e.clientX - b.left
      st.my = e.clientY - b.top
    }

    host.addEventListener('pointerenter', onEnter)
    host.addEventListener('pointermove', onMove)
    host.addEventListener('pointerleave', stop)
    host.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)

    return () => {
      if (st.raf) window.cancelAnimationFrame(st.raf)
      host.removeEventListener('pointerenter', onEnter)
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerleave', stop)
      host.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
    }
  }, [gap, size])

  return <canvas ref={canvasRef} className="lm-cover-px" aria-hidden="true" />
}
