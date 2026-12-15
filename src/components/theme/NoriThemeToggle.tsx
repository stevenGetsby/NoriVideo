'use client'

import { Moon, Sun } from '@/components/ui/icons'
import { useNoriTheme } from '@/lib/theme/useNoriTheme'

const lastNightKey = 'nori.lastNightPalette'
let lastNight: 'dark' | 'orange' | undefined

function nextNight() {
  try {
    const saved = window.localStorage.getItem(lastNightKey)
    if (saved === 'dark' || saved === 'orange') lastNight = saved
  } catch { /* Keep alternating in memory when storage is blocked. */ }
  lastNight = lastNight === 'dark' ? 'orange' : 'dark'
  try { window.localStorage.setItem(lastNightKey, lastNight) } catch { /* Session only. */ }
  return lastNight
}

export function NoriThemeToggle({ className = '' }: { className?: string }) {
  const { resolved, setPreference } = useNoriTheme()
  return (
    <div className={`nori-theme-toggle studio-day-night ${className}`} role="group" aria-label="外观模式切换" data-testid="nori-theme-toggle">
      <button type="button" className="nori-theme-toggle-btn" data-theme-mode="light"
        data-testid="nori-theme-toggle-light" aria-label="日间模式" title="切换为日间模式"
        aria-pressed={resolved === 'light'} onClick={event => {
          if (resolved !== 'light') setPreference('light', event)
        }}>
        <Sun size={14} strokeWidth={2} />
        <span className="nori-theme-toggle-label">日间</span>
      </button>
      <button type="button" className="nori-theme-toggle-btn" data-theme-mode="dark"
        data-testid="nori-theme-toggle-dark" aria-label="夜间模式" title="切换为夜间模式，每次从日间进入时交替使用蓝色和橙色"
        aria-pressed={resolved === 'dark'} onClick={event => {
          if (resolved === 'light') setPreference(nextNight(), event)
        }}>
        <Moon size={14} strokeWidth={2} />
        <span className="nori-theme-toggle-label">夜间</span>
      </button>
    </div>
  )
}
