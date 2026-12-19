import { ApiError } from '@/lib/api-errors'
import { getBatchRunById } from './service'
import { extractVoiceAudioFromVideo } from '@/lib/media/video-audio'
import { probeMediaDurationSeconds } from '@/lib/media/duration-probe'
import { registerFrameosMaterial } from '@/lib/frameos/material-service'
import { deleteObject, extractStorageKey, generateUniqueKey, getObjectBuffer, uploadObject } from '@/lib/storage'

export interface WorkflowVoiceClipRequest {
  shotId: string
  takeIndex: number
  taskId: string | null
  startSec: number
  endSec: number
  expectedRevision: number
}

export function parseVoiceClipRequest(raw: unknown): WorkflowVoiceClipRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApiError('INVALID_PARAMS', { message: '请选择来源镜头与截取区间。' })
  }
  const p = raw as Record<string, unknown>
  if (typeof p.shotId !== 'string' || !p.shotId.trim()
    || typeof p.takeIndex !== 'number' || !Number.isInteger(p.takeIndex) || p.takeIndex < 1
    || !(p.taskId === null || (typeof p.taskId === 'string' && p.taskId.length > 0))
    || typeof p.expectedRevision !== 'number' || !Number.isInteger(p.expectedRevision) || p.expectedRevision < 0
    || typeof p.startSec !== 'number' || !Number.isFinite(p.startSec) || p.startSec < 0
    || typeof p.endSec !== 'number' || !Number.isFinite(p.endSec)
    || p.endSec - p.startSec < 0.5 || p.endSec - p.startSec > 30) {
    throw new ApiError('INVALID_PARAMS', { message: '请选择有效的视频版本和 0.5–30 秒的音频区间。' })
  }
  return { shotId: p.shotId.trim(), takeIndex: p.takeIndex, taskId: p.taskId as string | null,
    startSec: p.startSec, endSec: p.endSec, expectedRevision: p.expectedRevision }
}

/** Uses only the authorised item's persisted take; never fetch a caller-provided URL. */
export async function extractWorkflowVoiceClip(input: WorkflowVoiceClipRequest & {
  workspaceOwnerId: string; actorId: string; runId: string; itemId: string
}) {
  const run = await getBatchRunById({ workspaceOwnerId: input.workspaceOwnerId, runId: input.runId, includeItems: true })
  const item = run?.items?.find((i) => i.id === input.itemId)
  if (!run || !item) throw new ApiError('NOT_FOUND', { message: '工作流条目不存在或无权操作。' })
  if ((item.revision ?? 0) !== input.expectedRevision) {
    throw new ApiError('STALE_REVISION', { message: '条目已更新，请刷新后重新选择视频版本。' })
  }
  const shot = item.stageOutputs.video_gen?.shots.find((s) => s.shotId === input.shotId)
  const take = shot?.takes.find((t) => t.takeIndex === input.takeIndex && (t.taskId ?? null) === input.taskId)
  if (!shot || !take || take.status !== 'ready') {
    throw new ApiError('INVALID_PARAMS', { message: '来源视频版本尚未就绪或已变化，请重新选择。' })
  }
  const sourceKey = extractStorageKey(take.storageKey || take.videoUrl)
  if (!sourceKey) throw new ApiError('INVALID_PARAMS', { message: '来源视频尚未保存到站内存储，暂时无法取音。' })
  const video = await getObjectBuffer(sourceKey)
  if (video.length > 256 * 1024 * 1024) throw new ApiError('INVALID_PARAMS', { message: '来源视频超过 256MB，请选择较短镜头。' })
  const sourceDuration = await probeMediaDurationSeconds(video)
  if (!sourceDuration || input.endSec > sourceDuration + 0.05) {
    throw new ApiError('INVALID_PARAMS', { message: '截取终点超过视频实际时长，请调整区间。' })
  }
  let audio: Buffer
  try {
    audio = await extractVoiceAudioFromVideo(video, input)
  } catch {
    throw new ApiError('INVALID_PARAMS', { message: '无法提取这段声音，请确认视频有音轨并调整区间。' })
  }
  const durationSeconds = await probeMediaDurationSeconds(audio)
  if (!durationSeconds || Math.abs(durationSeconds - (input.endSec - input.startSec)) > 0.15) {
    throw new ApiError('INVALID_PARAMS', { message: '音轨长度不足，请缩短截取区间。' })
  }
  const key = generateUniqueKey(`workflow-voice/${input.workspaceOwnerId}/${item.id}`, 'mp3')
  const storageKey = await uploadObject(audio, key, 1, 'audio/mpeg')
  try {
    const title = `镜头 ${shot.shotIndex} · v${take.takeIndex} · ${input.startSec}–${input.endSec} 秒`
    const material = await registerFrameosMaterial({
      userId: input.workspaceOwnerId, projectId: run.projectId, title, type: 'audio', source: 'creative', storageKey,
      metadata: { originType: 'workflow-voice-clip', durationSeconds,
        sourceRunId: run.id, sourceItemId: item.id, sourceShotId: shot.shotId,
        sourceTakeIndex: take.takeIndex, sourceTaskId: take.taskId ?? null,
        sourceVersion: take.sourceVersion ?? null, sourceStorageKey: sourceKey,
        startSec: input.startSec, endSec: input.endSec, createdBy: input.actorId },
    })
    return { materialId: material.id, url: material.resultUrl || storageKey, title: material.title, durationSeconds }
  } catch (error) {
    await deleteObject(storageKey).catch(() => undefined)
    throw error
  }
}
