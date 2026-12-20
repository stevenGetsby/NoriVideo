// Recovery belongs to one failed legacy generation, separate from published S4/S5 artifacts.
type Segment = { index: number; key: string; shots: Record<string, unknown>[]; pacingStyle: string }
export type LegacyBoardCheckpoint = { plan: string; segments: Segment[] }

export function legacyBoardRecovery(plan: string, count: number, saved?: LegacyBoardCheckpoint) {
  const segments = new Map<number, Segment>()
  if (saved?.plan === plan && Array.isArray(saved.segments)) {
    for (const entry of saved.segments) {
      if (entry && Number.isInteger(entry.index) && entry.index >= 1 && entry.index <= count &&
          typeof entry.pacingStyle === 'string' && Array.isArray(entry.shots) && entry.shots.length) {
        segments.set(entry.index, entry)
      }
    }
  }
  return {
    reuse(index: number, key: string, validate: (shots: Segment['shots']) => void) {
      const entry = segments.get(index)
      if (!entry) return
      segments.delete(index)
      if (entry.key !== key) return
      try { validate(entry.shots) } catch { return }
      segments.set(index, entry)
      return entry
    },
    remember(segment: Segment) { segments.set(segment.index, segment) },
    partial(): LegacyBoardCheckpoint | undefined {
      // A whole-board QC failure must not replay the same complete board indefinitely.
      if (!segments.size || segments.size >= count) return
      const snapshot = { plan, segments: [...segments.values()].sort((a, b) => a.index - b.index) }
      return JSON.stringify(snapshot).length <= 1_000_000 ? snapshot : undefined
    },
  }
}
