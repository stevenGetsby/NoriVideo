import type { PackageAudit } from './package-agent'
import { artifactBody, parseArtifact, uniqueKeys } from './skill-artifact'
import { boardSource, matchesContinuousSpeech } from './board-source'
import type { BatchItemDTO } from './types'
import { recoverShotSpeech } from './board-speech'
import { activeRewrite } from './stage-integrity'

// Only the first response can match the original chunk prompt. The worker checks
// its exact input hash again before using it. Never fabricate a saved segment.
export function repairPlan(report?: PackageAudit, item?: BatchItemDTO) {
  if (
    !report?.segmentPlanKey ||
    !report.contextKey ||
    !report.segmentCount ||
    report.planBoard ||
    report.steps?.length
  )
    return
  const saved = new Set(report.segments?.map((s) => s.index))
  const notes: string[] = []
  let source: ReturnType<typeof boardSource>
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
        source ??= boardSource(item)
        if (source?.groupIssue || source?.beats.length !== report.segmentCount) return
        const cuts = source.beats[i - 1].cuts
        const shot = value.shots[0]
        if (!cuts) return
        const repair = recoverShotSpeech(shot, cuts)
        if (/”\s*(?:更正为|修正为)\s*“/.test(String(repair?.videoPrompt ?? shot.videoPrompt))) return
        if (repair) notes.push(...repair.notes.map((note) => `第 ${i} 段 · ${note}`))
        else if (matchesContinuousSpeech(shot.videoPrompt, Number(shot.durationSec), cuts))
          notes.push(`第 ${i} 段 · 按原稿时间窗复核跨镜续音，保留提示词`)
        else return
      } else notes.push(`第 ${i} 段 · 修复原始返回的结构标点`)
      candidates.push(turn)
    } catch {
      return
    }
  }
  return candidates.length ? { candidates, notes } : undefined
}

export function repairCandidates(report?: PackageAudit, item?: BatchItemDTO) {
  return repairPlan(report, item)?.candidates
}
