import type { Direction } from './board-direction'

// Guidance only. The request budget and context guards apply to the complete prompt.
export const directionFields = [
  ['opening', '开场交接', 2000],
  ['closing', '收尾交接', 2000],
  ['design', '镜头设计', 4000],
  ['quote', '原文引用', 600],
] as const

// Only fixed labels and counts may be exposed to accounts without package access.
export function directionNotices(plan?: Direction[]): string[] {
  if (!Array.isArray(plan)) return []
  return plan.flatMap((row, index) =>
    directionFields.flatMap(([key, label, suggested]) => {
      const text = row?.[key]
      if (typeof text !== 'string') return []
      const length = Array.from(text.trim()).length
      if (length > suggested) return [`第 ${index + 1} 段${label}较长（${length} 字），已完整保留。`]
      if (key !== 'quote' && length > 0 && length < 4) return [`第 ${index + 1} 段${label}较简略，请核对镜头衔接。`]
      return []
    }),
  )
}
