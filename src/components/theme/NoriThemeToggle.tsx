'use client'

import { useNoriTheme } from '@/lib/theme/useNoriTheme'

const choices = [
  ['dark', '蓝色'],
  ['orange', '橙色'],
  ['light', '日间白色'],
] as const

export function NoriThemeToggle({ className = '' }: { className?: string }) {
  const { preference, resolved, setPreference } = useNoriTheme()
  return (
    <div
      className={`nori-theme-toggle studio-palette ${className}`}
      role="group"
      aria-label="外观模式切换"
      data-testid="nori-theme-toggle"
    >
      {choices.map(([key, label]) => (
        <button
          key={key}
          type="button"
          className="nori-theme-toggle-btn"
          data-theme-mode={key}
          data-testid={`nori-theme-toggle-${key}`}
          aria-label={label}
          title={label}
          aria-pressed={(preference === 'system' ? resolved : preference) === key}
          onClick={(event) => setPreference(key, event)}
        >
          <span />
        </button>
      ))}
    </div>
  )
}
