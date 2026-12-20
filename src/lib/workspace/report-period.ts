const DAY = 86_400_000
const OFFSET = 8 * 3_600_000
export type ReportPeriod = { gte?: Date; lt?: Date }
export type ReportPreset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'all' | 'custom'

export function reportDate(value: Date | string) {
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? new Date(ms + OFFSET).toISOString().slice(0, 10) : ''
}

export function presetDates(preset: ReportPreset, now = new Date()) {
  const today = reportDate(now)
  const ago = (days: number) => reportDate(new Date(now.getTime() - days * DAY))
  if (preset === 'all') return { start: '', end: '' }
  if (preset === 'yesterday') return { start: ago(1), end: ago(1) }
  const start = preset === 'month' ? `${today.slice(0, 7)}-01` : ago(preset === 'today' ? 0 : preset === '30d' ? 29 : 6)
  return { start, end: today }
}

// Both inputs are inclusive Shanghai calendar dates. MySQL receives an exclusive upper bound.
export function reportPeriod(start: string, end: string): ReportPeriod | null {
  const period: ReportPeriod = {}
  for (const day of [start, end]) {
    if (!day) continue
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day) || reportDate(`${day}T00:00:00+08:00`) !== day) return null
  }
  if (start && end && start > end) return null
  if (start) period.gte = new Date(`${start}T00:00:00+08:00`)
  if (end) period.lt = new Date(Date.parse(`${end}T00:00:00+08:00`) + DAY)
  return period
}
