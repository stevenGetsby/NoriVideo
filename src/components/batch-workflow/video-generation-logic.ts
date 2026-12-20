import { confirmAction } from '@/lib/ui/feedback'
import { formatPointsFromCny } from '@/lib/batch-workflow/progress-estimate'
import type {
  BatchItemDTO,
  StoryboardArtifact,
  VideoGenShotOverride,
} from '@/lib/batch-workflow/types'

export interface VideoGenerationOptions {
  shotIds?: string[]
  confirmReroll?: boolean
  forceRerun?: boolean
  updatedStoryboard?: StoryboardArtifact
  shotOverrides?: Record<string, VideoGenShotOverride>
}

export function hasReadyVideoTake(item: Pick<BatchItemDTO, 'stageOutputs'>): boolean {
  return Boolean(item.stageOutputs.video_gen?.shots.some((shot) => (
    shot.takes.some((take) => take.status === 'ready')
  )))
}

export function buildVideoGenerationBody(
  item: Pick<BatchItemDTO, 'stageOutputs'>,
  opts: VideoGenerationOptions = {},
): {
  action: 'generate'
  shotIds?: string[]
  regenerateAll?: true
  forceRerun?: true
  shotOverrides?: Record<string, VideoGenShotOverride>
} {
  const hasTargets = Boolean(opts.shotIds?.length)
  const regenerateAll = Boolean(opts.forceRerun && !hasTargets && hasReadyVideoTake(item))
  return {
    action: 'generate',
    ...(hasTargets ? { shotIds: opts.shotIds } : {}),
    ...(regenerateAll ? { regenerateAll: true as const } : {}),
    ...(opts.forceRerun ? { forceRerun: true as const } : {}),
    ...(opts.shotOverrides && hasTargets ? { shotOverrides: opts.shotOverrides } : {}),
  }
}

export function confirmVideoBatch(
  shots: readonly { shotId: string }[],
  targetIds: readonly string[],
  prices?: Record<string, number | null>,
  reroll = false,
): Promise<boolean> {
  const ids = targetIds.length ? targetIds : shots.map(shot => shot.shotId)
  if (!ids.length) return Promise.resolve(false)
  const scope = reroll ? '重抽' : ids.length === shots.length ? '生成全部' : '生成剩余'
  const costs = ids.map(id => prices?.[id])
  const estimate = costs.every((cost): cost is number => typeof cost === 'number' && Number.isFinite(cost) && cost >= 0)
    ? `预计消耗 ${formatPointsFromCny(costs.reduce((sum, cost) => sum + cost, 0), { unit: true })}`
    : '暂无完整报价，生成将消耗积分'
  return confirmAction({
    title: `确认${scope} ${ids.length} 个镜头的视频？`,
    message: `${estimate}，按实际用量结算。提交后任务可能立即开始，已提交的生成请求可能无法撤回。已有视频会保留。`,
    confirmLabel: `确认生成 ${ids.length} 镜`,
    cancelLabel: '取消',
    focusCancel: true,
    danger: true,
  })
}

export function getRegenerateAllCostConfirmation(item: Pick<BatchItemDTO, 'stageOutputs'>): string | null {
  if (!hasReadyVideoTake(item)) return null
  const shotCount = item.stageOutputs.storyboard?.shots.length
    || item.stageOutputs.video_gen?.shots.length
    || 0
  return `将重新生成全部 ${shotCount} 个镜头，并重新消耗对应的视频生成额度；旧版本会保留。确认整体重抽吗？`
}

export function deriveVideoShotOverrides(
  storyboard: StoryboardArtifact | undefined,
  shotIds?: string[],
): Record<string, VideoGenShotOverride> | undefined {
  if (!storyboard || !shotIds?.length) return undefined
  const overrides = Object.fromEntries(storyboard.shots
    .filter((shot) => shotIds.includes(shot.shotId))
    .map((shot) => [shot.shotId, {
      durationSeconds: shot.durationSec,
      prompt: shot.videoPrompt,
      inputMode: shot.inputMode,
    }]))
  return Object.keys(overrides).length > 0 ? overrides : undefined
}
