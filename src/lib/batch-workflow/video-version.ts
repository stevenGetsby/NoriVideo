import type {
  BatchItemStageOutputs,
  StoryboardShotItem,
  VideoGenShotEntry,
  VideoShotTake,
  WorkflowAssetItem,
} from './types'
import { identity } from './stage-integrity'

// A shot ID locates a slot. Its content and referenced media establish the version.
// Model / resolution overrides remain per-take choices and are reported separately.
export function shotVersion(shot: StoryboardShotItem, assets: WorkflowAssetItem[] = []) {
  const media = new Map(assets.map((a) => [a.id, a]))
  return (
    'v1:' +
    identity([
      shot.videoPrompt,
      shot.durationSec,
      shot.dialogue,
      shot.firstFramePrompt,
      shot.negativeConstraints,
      shot.inputMode,
      shot.shotType,
      shot.cameraMovement,
      shot.visualDescription,
      (shot.referencedAssetIds || []).map((id) => {
        const a = media.get(id)
        return [id, a?.materialId, a?.storageKey, a?.voiceMaterialId]
      }),
    ])
  )
}

export type Match = 'current' | 'adopted' | 'historical' | 'unverified'
export function takeMatch(take: VideoShotTake, shot?: StoryboardShotItem, assets?: WorkflowAssetItem[]): Match {
  if (!shot) return 'unverified'
  const version = shotVersion(shot, assets)
  if (take.sourceVersion === version) return 'current'
  if (take.acceptedVersion === version) return 'adopted'
  if (take.sourceVersion || take.acceptedVersion || (take.durationSec && shot.durationSec && take.durationSec !== shot.durationSec))
    return 'historical'
  // Old tasks stored the compiled prompt, including the image directory and suffix rules.
  const source = shot.videoPrompt?.trim()
  if (!source || !take.prompt || !take.durationSec || !shot.durationSec) return 'unverified'
  const restored = take.prompt.replace(/图\d+（([^（）\n]+)）/gu, '@$1').trim()
  const body = '\n' + restored + '\n'
  const matches = body.includes('\n' + source + '\n') || body.includes('\n' + source + '；画面风格：')
  return matches ? 'current' : 'unverified'
}
export function usableMatch(match: Match) {
  return match === 'current' || match === 'adopted'
}
export function readyTake(entry: VideoGenShotEntry) {
  const selected = entry.takes[entry.selectedTakeIndex]
  const ready = (t?: VideoShotTake) => t?.status === 'ready' && !!(t.storageKey || t.videoUrl)
  return ready(selected) ? selected : [...entry.takes].reverse().find(ready)
}
export type HistorySelection = { shotId: string; takeIndex: number; acceptVersion: string }

// Only the current preview can be approved in bulk. Switching versions remains a single-shot action.
export function reviewableHistory(outputs: BatchItemStageOutputs) {
  const board = new Map(outputs.storyboard?.shots.map(shot => [shot.shotId, shot]))
  const assets = outputs.asset_extraction?.items
  return (outputs.video_gen?.shots ?? []).flatMap(entry => {
    const shot = board.get(entry.shotId)
    const take = readyTake(entry)
    if (!shot || !take || !(take.videoUrl?.trim() || take.storageKey?.trim())
      || entry.takes.some(t => t.status === 'queued' || t.status === 'processing')
      || usableMatch(takeMatch(take, shot, assets))) return []
    const selection: HistorySelection = {
      shotId: entry.shotId, takeIndex: entry.takes.indexOf(take), acceptVersion: shotVersion(shot, assets),
    }
    return [{ shot, take, selection }]
  })
}

export function currentVideoCounts(outputs: BatchItemStageOutputs) {
  const video = outputs.video_gen,
    board = outputs.storyboard?.shots
  if (!video?.shots || !board?.length) return video
  const entries = new Map(video.shots.map((s) => [s.shotId, s]))
  let readyCount = 0,
    failedCount = 0
  for (const shot of board) {
    const entry = entries.get(shot.shotId)
    if (!entry || entry.takes.some((t) => t.status === 'processing' || t.status === 'queued')) continue
    const take = readyTake(entry)
    if (take && usableMatch(takeMatch(take, shot, outputs.asset_extraction?.items))) readyCount++
    else if (!take && entry.takes.at(-1)?.status === 'failed') failedCount++
  }
  return {
    ...video,
    readyCount,
    failedCount,
    totalCount: board.length,
    pendingCount: board.length - readyCount - failedCount,
  }
}
