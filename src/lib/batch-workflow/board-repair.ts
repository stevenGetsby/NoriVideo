import type { PackageAudit } from './package-agent'
import { parseArtifact } from './skill-artifact'

// Only the first response can match the original chunk prompt. The worker checks
// its exact input hash again before using it. Never fabricate a saved segment.
export function repairCandidates(report?: PackageAudit) {
  if (
    !report?.segmentPlanKey ||
    !report.contextKey ||
    !report.segmentCount ||
    report.planBoard ||
    report.steps?.length
  )
    return
  const saved = new Set(report.segments?.map((s) => s.index))
  const candidates: PackageAudit['turns'] = []
  for (let i = 1; i <= report.segmentCount; i++) {
    if (saved.has(i)) continue
    const turn = report.turns.find((t) => t.action === `batch-workflow.storyboard.chunk_${i}`)
    if (!turn?.inputHash || turn.truncated) return
    try {
      const { value, change } = parseArtifact(turn.text)
      if (!change || !Array.isArray(value.shots) || !value.shots.length) return
      candidates.push(turn)
    } catch {
      return
    }
  }
  return candidates.length ? candidates : undefined
}
