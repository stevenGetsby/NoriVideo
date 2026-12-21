import { NextRequest } from 'next/server'
import { workflowJson } from '@/lib/batch-workflow/workflow-response'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth, requireUserPermission } from '@/lib/api-auth'
import { setAccountActorContext } from '@/lib/account/request-context'
import { getWorkspaceActor, isProjectHiddenFromActor } from '@/lib/collaboration/access'
import { resolveTaskLocale } from '@/lib/task/resolve-locale'
import { prisma } from '@/lib/prisma'
import { resolveVoiceLibraryPlan } from '@/lib/batch-workflow/voice-library'
import { getBatchRunById } from '@/lib/batch-workflow/service'
import {
  deleteImageLessAssets,
  bindBatchItemAssetMaterial,
  generateBatchItemAssets,
  generateBatchItemReverseAngleAsset,
} from '@/lib/batch-workflow/executor'
import type { ImageQualityLevel } from '@/lib/batch-workflow/types'

const ALLOWED_IMAGE_QUALITIES = new Set<ImageQualityLevel>(['low', 'medium', 'high'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export const POST = apiHandler(async (
  request: NextRequest,
  context: { params: Promise<{ runId: string; itemId: string }> },
) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  const actor = getWorkspaceActor(authResult.session)
  setAccountActorContext(actor.actorId, actor.workspaceOwnerId)
  const { runId, itemId } = await context.params

  const trimmedRunId = runId?.trim()
  const trimmedItemId = itemId?.trim()
  if (!trimmedRunId || !trimmedItemId) {
    throw new ApiError('INVALID_PARAMS', { message: '缺少 runId 或 itemId 参数。' })
  }

  const existing = await getBatchRunById({
    workspaceOwnerId: actor.workspaceOwnerId,
    runId: trimmedRunId,
    includeItems: false,
  })
  if (!existing) {
    throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权操作。' })
  }
  if (await isProjectHiddenFromActor(actor, existing.projectId)) {
    throw new ApiError('FORBIDDEN', { message: '当前账号无权操作该工作流的资产。' })
  }

  const body = await request.json().catch(() => null)
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_PARAMS', { message: '请求体必须为有效的 JSON 对象。' })
  }

  if (body.expectedRevision !== undefined && (typeof body.expectedRevision !== 'number' || !Number.isInteger(body.expectedRevision) || body.expectedRevision < 0)) {
    throw new ApiError('INVALID_PARAMS', { message: 'expectedRevision 必须为非负整数。' })
  }

  // Uploading to the material library precedes binding and does not yet advance the item revision.
  // Serialize that gap with cleanup across tabs and app replicas. Never release another request's lease.
  if (body.action === 'begin_upload' || body.action === 'end_upload' || body.action === 'delete_imageless') {
    const { redis } = await import('@/lib/redis')
    const key = `workflow:asset-edit:${JSON.stringify([actor.workspaceOwnerId, trimmedRunId, trimmedItemId])}`
    const release = (token: string) => redis.eval(
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0', 1, key, token,
    )
    if (body.action === 'end_upload') {
      if (typeof body.token !== 'string') throw new ApiError('INVALID_PARAMS')
      await release(body.token)
      return Response.json({ ok: true })
    }
    const ids = body.assetItemIds
    if (body.action === 'delete_imageless' && (body.confirmed !== true || typeof body.expectedRevision !== 'number' ||
      !Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id))) {
      throw new ApiError('INVALID_PARAMS', { message: '请重新确认无图资产清单。' })
    }
    const token = crypto.randomUUID()
    const upload = body.action === 'begin_upload'
    if (!await redis.set(key, token, 'EX', upload ? 1800 : 60, 'NX')) {
      throw new ApiError('STAGE_ALREADY_RUNNING', { message: '本条目正在上传图片或清理资产，请稍后重试。' })
    }
    let keepLease = false
    try {
      if (upload) {
        const current = await getBatchRunById({ workspaceOwnerId: actor.workspaceOwnerId, runId: trimmedRunId, includeItems: true })
        const item = current?.items?.find(entry => entry.id === trimmedItemId)
        if (!item?.stageOutputs.asset_extraction?.items.some(asset => asset.id === body.assetItemId)) {
          throw new ApiError('NOT_FOUND', { message: '目标资产已变化，未开始上传。' })
        }
        keepLease = true
        return Response.json({ token })
      }
      const result = await deleteImageLessAssets({
        workspaceOwnerId: actor.workspaceOwnerId, batchRunId: trimmedRunId, itemId: trimmedItemId,
        expectedRevision: body.expectedRevision as number, ids: ids as string[],
      })
      return workflowJson(authResult.session, result)
    } finally {
      if (!keepLease) await release(token)
    }
  }

  if (body.action === 'generate') {
    let assetItemIds: string[] | undefined
    if (body.assetItemIds !== undefined) {
      if (!Array.isArray(body.assetItemIds) || body.assetItemIds.some((id) => typeof id !== 'string' || !id.trim())) {
        throw new ApiError('INVALID_PARAMS', { message: 'assetItemIds 必须为非空字符串数组。' })
      }
      assetItemIds = body.assetItemIds.map((id) => (id as string).trim())
    }
    if (body.imageModelKeyOverride !== undefined && body.imageModelKeyOverride !== null && typeof body.imageModelKeyOverride !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'imageModelKeyOverride 必须为字符串或 null。' })
    }
    if (body.resolutionOverride !== undefined && body.resolutionOverride !== null && typeof body.resolutionOverride !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'resolutionOverride 必须为字符串或 null。' })
    }
    if (
      body.qualityOverride !== undefined
      && body.qualityOverride !== null
      && (typeof body.qualityOverride !== 'string' || !ALLOWED_IMAGE_QUALITIES.has(body.qualityOverride as ImageQualityLevel))
    ) {
      throw new ApiError('INVALID_PARAMS', { message: 'qualityOverride 必须为 low、medium、high 或 null。' })
    }

    const locale = resolveTaskLocale(request, body) ?? 'zh'
    const result = await generateBatchItemAssets({
      workspaceOwnerId: actor.workspaceOwnerId,
      actorId: actor.actorId,
      batchRunId: trimmedRunId,
      itemId: trimmedItemId,
      ...(assetItemIds !== undefined ? { assetItemIds } : {}),
      ...(body.imageModelKeyOverride !== undefined
        ? { imageModelKeyOverride: typeof body.imageModelKeyOverride === 'string' ? body.imageModelKeyOverride.trim() || null : null }
        : {}),
      ...(body.resolutionOverride !== undefined
        ? { resolutionOverride: typeof body.resolutionOverride === 'string' ? body.resolutionOverride.trim() || null : null }
        : {}),
      ...(body.qualityOverride !== undefined
        ? { qualityOverride: (body.qualityOverride as ImageQualityLevel | null) ?? null }
        : {}),
      ...(typeof body.expectedRevision === 'number' ? { expectedRevision: body.expectedRevision } : {}),
      locale,
    })

    return workflowJson(authResult.session, {
      run: result.run,
      item: result.item,
      submittedCount: result.submittedCount,
      failedCount: result.failedCount,
      taskIds: result.taskIds,
    })
  }

  if (body.action === 'generate_reverse_angle') {
    const sourceAssetItemId = typeof body.sourceAssetItemId === 'string' ? body.sourceAssetItemId.trim() : ''
    if (!sourceAssetItemId) {
      throw new ApiError('INVALID_PARAMS', { message: '缺少原场景资产标识（sourceAssetItemId）。' })
    }
    if (body.promptOverride !== undefined && body.promptOverride !== null && typeof body.promptOverride !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'promptOverride 必须为字符串或 null。' })
    }
    if (body.imageModelKeyOverride !== undefined && body.imageModelKeyOverride !== null && typeof body.imageModelKeyOverride !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'imageModelKeyOverride 必须为字符串或 null。' })
    }
    if (body.resolutionOverride !== undefined && body.resolutionOverride !== null && typeof body.resolutionOverride !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'resolutionOverride 必须为字符串或 null。' })
    }
    if (
      body.qualityOverride !== undefined
      && body.qualityOverride !== null
      && (typeof body.qualityOverride !== 'string' || !ALLOWED_IMAGE_QUALITIES.has(body.qualityOverride as ImageQualityLevel))
    ) {
      throw new ApiError('INVALID_PARAMS', { message: 'qualityOverride 必须为 low、medium、high 或 null。' })
    }

    const locale = resolveTaskLocale(request, body) ?? 'zh'
    const result = await generateBatchItemReverseAngleAsset({
      workspaceOwnerId: actor.workspaceOwnerId,
      actorId: actor.actorId,
      batchRunId: trimmedRunId,
      itemId: trimmedItemId,
      sourceAssetItemId,
      ...(body.promptOverride !== undefined
        ? { promptOverride: typeof body.promptOverride === 'string' ? body.promptOverride.trim() || null : null }
        : {}),
      ...(body.imageModelKeyOverride !== undefined
        ? { imageModelKeyOverride: typeof body.imageModelKeyOverride === 'string' ? body.imageModelKeyOverride.trim() || null : null }
        : {}),
      ...(body.resolutionOverride !== undefined
        ? { resolutionOverride: typeof body.resolutionOverride === 'string' ? body.resolutionOverride.trim() || null : null }
        : {}),
      ...(body.qualityOverride !== undefined
        ? { qualityOverride: (body.qualityOverride as ImageQualityLevel | null) ?? null }
        : {}),
      ...(typeof body.expectedRevision === 'number' ? { expectedRevision: body.expectedRevision } : {}),
      locale,
    })

    return workflowJson(authResult.session, {
      run: result.run,
      item: result.item,
      createdAsset: result.createdAsset,
      submittedCount: result.submittedCount,
      failedCount: result.failedCount,
      taskIds: result.taskIds,
    })
  }

  if (body.action === 'previewVoiceLibrary' || (body.action === 'bind' && body.librarySync !== undefined)) {
    const writeAuth = await requireUserPermission(['assetWrite'])
    if (isErrorResponse(writeAuth)) return writeAuth
    if (writeAuth.session.user.id !== authResult.session.user.id) throw new ApiError('FORBIDDEN')
  }

  if (body.action === 'previewVoiceLibrary') {
    const run = await getBatchRunById({ workspaceOwnerId: actor.workspaceOwnerId, runId: trimmedRunId, includeItems: true })
    const item = run?.items?.find((entry) => entry.id === trimmedItemId)
    const asset = item?.stageOutputs.asset_extraction?.items.find((entry) => entry.id === body.assetItemId)
    const voiceId = typeof body.voiceMaterialId === 'string' ? body.voiceMaterialId.trim() : ''
    if (!run || !item || !asset || !voiceId) throw new ApiError('INVALID_PARAMS')
    if (item.revision !== body.expectedRevision) throw new ApiError('STALE_REVISION')
    const { plan } = await resolveVoiceLibraryPlan(prisma, {
      session: authResult.session, userId: actor.workspaceOwnerId, projectId: run.projectId,
      runId: run.id, itemId: item.id, revision: item.revision ?? 0, asset, voiceId,
    })
    return workflowJson(authResult.session, { plan })
  }

  if (body.action === 'bind') {
    const assetItemId = typeof body.assetItemId === 'string' ? body.assetItemId.trim() : ''
    if (!assetItemId) {
      throw new ApiError('INVALID_PARAMS', { message: '缺少目标资产标识（assetItemId）。' })
    }
    if (body.materialId !== undefined && body.materialId !== null && typeof body.materialId !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'materialId 必须为字符串或 null。' })
    }
    if (body.voiceMaterialId !== undefined && body.voiceMaterialId !== null && typeof body.voiceMaterialId !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'voiceMaterialId 必须为字符串或 null。' })
    }
    if (body.clearVoice !== undefined && typeof body.clearVoice !== 'boolean') {
      throw new ApiError('INVALID_PARAMS', { message: 'clearVoice 必须为布尔值。' })
    }
    if (
      body.selectVersionIndex !== undefined
      && body.selectVersionIndex !== null
      && (typeof body.selectVersionIndex !== 'number' || !Number.isInteger(body.selectVersionIndex) || body.selectVersionIndex < 0)
    ) {
      throw new ApiError('INVALID_PARAMS', { message: 'selectVersionIndex 必须为非负整数或 null。' })
    }

    const consent = body.librarySync
    if (consent !== undefined && (!isPlainObject(consent) || typeof consent.token !== 'string' || !consent.token ||
      typeof consent.replace !== 'boolean' || !body.voiceMaterialId || body.clearVoice || body.materialId ||
      body.selectVersionIndex != null || typeof body.expectedRevision !== 'number')) throw new ApiError('INVALID_PARAMS')
    const result = await bindBatchItemAssetMaterial({
      ...(isPlainObject(consent) ? { librarySync: { session: authResult.session, consent: { token: String(consent.token), replace: consent.replace === true } } } : {}),
      workspaceOwnerId: actor.workspaceOwnerId,
      batchRunId: trimmedRunId,
      itemId: trimmedItemId,
      assetItemId,
      ...(body.materialId !== undefined
        ? { materialId: typeof body.materialId === 'string' ? body.materialId.trim() || null : null }
        : {}),
      ...(body.voiceMaterialId !== undefined
        ? { voiceMaterialId: typeof body.voiceMaterialId === 'string' ? body.voiceMaterialId.trim() || null : null }
        : {}),
      ...(body.clearVoice !== undefined ? { clearVoice: body.clearVoice as boolean } : {}),
      ...(body.selectVersionIndex !== undefined
        ? { selectVersionIndex: (body.selectVersionIndex as number | null) ?? null }
        : {}),
      ...(typeof body.expectedRevision === 'number' ? { expectedRevision: body.expectedRevision } : {}),
    })

    return workflowJson(authResult.session, {
      run: result.run,
      item: result.item,
    })
  }

  throw new ApiError('INVALID_PARAMS', { message: 'action 必须为 generate、generate_reverse_angle、previewVoiceLibrary 或 bind。' })
})
