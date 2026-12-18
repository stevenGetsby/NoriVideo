import type { PackageAudit } from './package-agent'
import { artifactBody, parseArtifact, uniqueKeys } from './skill-artifact'
import { boardSource, matchesContinuousSpeech } from './board-source'
import type { BatchItemDTO } from './types'
import { activeRewrite } from './stage-integrity'

// Only the first response can match the original chunk prompt. The worker checks
// its exact input hash again before using it. Never fabricate a saved segment.
export function repairCandidates(report?: PackageAudit, item?: BatchItemDTO) {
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
      if (!Array.isArray(value.shots) || !value.shots.length) return
      if (!change) {
        if (
          !item ||
          activeRewrite(item) ||
          value.shots.length !== 1 ||
          value.tool ||
          !uniqueKeys(artifactBody(turn.text))
        )
          return
        const source = boardSource(item)
        if (source?.groupIssue || source?.beats.length !== report.segmentCount) return
        const cuts = source.beats[i - 1].cuts
        const shot = value.shots[0]
        if (!cuts || !matchesContinuousSpeech(shot.videoPrompt, Number(shot.durationSec), cuts)) return
      }
      candidates.push(turn)
    } catch {
      return
    }
  }
  return candidates.length ? candidates : undefined
}
