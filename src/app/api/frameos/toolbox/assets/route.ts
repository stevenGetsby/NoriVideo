import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { generationSource } from '@/lib/frameos/generation-source'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth } from '@/lib/api-auth'
import { getWorkspaceActor, projectReadScopeWhere, projectReadWhere, workspaceUserWhere } from '@/lib/collaboration/access'
import { resolveProjectAssetScope } from '@/lib/frameos/project-asset-scope'
import { cnyToPoints } from '@/lib/billing'
import { prisma } from '@/lib/prisma'
import { extractStorageKey, getSignedUrl } from '@/lib/storage'
import { specificFailure } from '@/lib/errors/generation-failure'
import { publicGenerationTaskId, publicTaskError } from '@/lib/task/public-presentation'
import { publicHistoryModelId } from '@/lib/task/public-model-presentation'

const TOOLBOX_GENERATION_BIZ_TYPES = [
  'image_generation',
  'video_generation',
  'audio_generation',
  'model3d_generation',
] as const

function toolboxBizTypesFor(type: string | null): string[] {
  if (type === 'image') return ['image_generation']
  if (type === 'video') return ['video_generation']
  if (type === 'audio') return ['audio_generation']
  if (type === 'model3d') return ['model3d_generation']
  return [...TOOLBOX_GENERATION_BIZ_TYPES]
}

function taskCostPoints(billingInfo: unknown, taskStatus: string): number | null {
  const info = billingInfo && typeof billingInfo === 'object' && !Array.isArray(billingInfo)
    ? billingInfo as Record<string, unknown>
    : null
  if (!info || info.billable !== true || taskStatus !== 'completed') return null
  const cost = Number(info.chargedCost)
  if (!Number.isFinite(cost) || cost < 0) return null
  return cnyToPoints(cost)
}

export const GET = apiHandler(async (request: NextRequest) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  const { session } = authResult
  const type = request.nextUrl.searchParams.get('type')
  const source = request.nextUrl.searchParams.get('source')?.trim() || ''
  if (source && source !== 'toolbox') {
    throw new ApiError('INVALID_PARAMS', { message: 'source 仅支持 toolbox。' })
  }
  const workId = request.nextUrl.searchParams.get('workId')?.trim() || ''
  const projectId = request.nextUrl.searchParams.get('projectId')?.trim() || ''
  const assetIdsParam = request.nextUrl.searchParams.get('assetIds')
  const assetIds = assetIdsParam === null
    ? []
    : Array.from(new Set(assetIdsParam.split(',').map((value) => value.trim()).filter(Boolean)))
  const taskIdsParam = request.nextUrl.searchParams.get('taskIds')
  const taskIds = taskIdsParam === null
    ? []
    : Array.from(new Set(taskIdsParam.split(',').map((value) => value.trim()).filter(Boolean)))
  if (
    (assetIdsParam !== null
      && (assetIds.length === 0 || assetIds.length > 200 || assetIds.some((id) => id.length > 191)))
    || (taskIdsParam !== null
      && (taskIds.length === 0 || taskIds.length > 200 || taskIds.some((id) => id.length > 191)))
    || (assetIdsParam !== null && taskIdsParam !== null)
  ) {
    throw new ApiError('INVALID_PARAMS', { message: 'assetIds/taskIds 格式无效或超过 200 个。' })
  }
  const limitRaw = Number(request.nextUrl.searchParams.get('limit') || 80)
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.floor(limitRaw))) : 80
  const cursor = request.nextUrl.searchParams.get('cursor')?.trim() || ''
  if (cursor && !/^[\w-]+$/.test(cursor)) {
    throw new ApiError('INVALID_PARAMS', { message: '历史分页游标无效。' })
  }
  const actor = getWorkspaceActor(session)
  let projectScope: Prisma.FrameosToolboxAssetWhereInput
  if (workId) {
    const assetScope = await resolveProjectAssetScope(session, { workId, projectId })
    projectScope = { projectId: { in: assetScope.projectIds } }
  } else if (projectId) {
    if (!actor.isManagement) {
      const readableProject = await prisma.project.findFirst({
        where: projectReadWhere(session, projectId),
        select: { id: true },
      })
      // Do not reveal whether the project or any generated history exists.
      if (!readableProject) throw new ApiError('NOT_FOUND')
    }
    projectScope = { projectId }
  } else if (actor.isManagement) {
    // Managers retain workspace-wide history, including legacy/orphaned rows.
    projectScope = {}
  } else {
    const readableProjects = await prisma.project.findMany({
      where: projectReadScopeWhere(session),
      select: { id: true },
    })
    projectScope = {
      OR: [
        { projectId: null, userId: actor.actorId },
        { projectId: { in: readableProjects.map((project) => project.id) } },
      ],
    }
  }
  const workspaceUsers = await prisma.user.findMany({
    where: workspaceUserWhere(actor.workspaceOwnerId),
    select: { id: true },
  })
  const workspaceUserIds = workspaceUsers.map((user) => user.id)
  const isHistoryListing = assetIdsParam === null && taskIdsParam === null
  const listWhere: Prisma.FrameosToolboxAssetWhereInput = {
    userId: { in: workspaceUserIds },
    ...projectScope,
    ...(source && isHistoryListing ? {
      source,
      AND: ['batchRunId','batchItemId','canvasId'].map(field => ({ OR: [
        { params: { path: `$.${field}`, equals: Prisma.AnyNull } },
        { params: { path: `$.${field}`, equals: '' } },
      ] })),
      // Character audition/voice-binding tasks also use the same durable
      // asset table. A source-only filter is therefore not strong enough
      // for the Toolbox history surface, especially for legacy rows.
      bizType: { in: toolboxBizTypesFor(type) },
    } : {}),
    ...(assetIds.length > 0 ? { id: { in: assetIds } } : {}),
    ...(type === 'image' || type === 'video' || type === 'audio' || type === 'model3d' ? { type } : {}),
  }
  const [assets, total] = await Promise.all([
    prisma.frameosToolboxAsset.findMany({
      where: listWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: assetIds.length > 0 ? assetIds.length : limit,
      ...(cursor && assetIds.length === 0 ? { cursor: { id: cursor }, skip: 1 } : {}),
    }),
    isHistoryListing ? prisma.frameosToolboxAsset.count({ where: listWhere }) : Promise.resolve(null),
  ])
  const tasks = assets.length > 0 || taskIds.length > 0
    ? await prisma.task.findMany({
      where: {
        userId: { in: workspaceUserIds },
        targetType: 'FrameosToolboxAsset',
        ...(assets.length > 0 && taskIdsParam === null ? { targetId: { in: assets.map((asset) => asset.id) } } : {}),
        ...(taskIds.length > 0 ? { id: { in: taskIds } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    })
    : []
  const latestTask = new Map<string, typeof tasks[number]>()
  for (const task of tasks) {
    if (!latestTask.has(task.targetId)) latestTask.set(task.targetId, task)
  }
  const recoveredTaskAssets = taskIdsParam !== null && tasks.length > 0
    ? await prisma.frameosToolboxAsset.findMany({
      where: {
        userId: { in: workspaceUserIds },
        ...projectScope,
        id: { in: tasks.map((task) => task.targetId) },
        ...(type === 'image' || type === 'video' || type === 'audio' || type === 'model3d' ? { type } : {}),
      },
    })
    : []
  const recoveredAssetById = new Map(recoveredTaskAssets.map((asset) => [asset.id, asset]))
  const orderedAssets = taskIdsParam !== null
    ? tasks.map((task) => recoveredAssetById.get(task.targetId))
      .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset))
    : assets
  const materialIds = Array.from(new Set(orderedAssets.map((asset) => asset.materialId).filter((id): id is string => Boolean(id))))
  const materials = materialIds.length > 0
    ? await prisma.frameosMaterial.findMany({
      where: { id: { in: materialIds }, userId: { in: workspaceUserIds }, deletedAt: null },
      select: { id: true, metadata: true },
    })
    : []
  const materialMetadata = new Map(materials.map((material) => [material.id, material.metadata]))
  return NextResponse.json({
    pagination: {
      nextCursor: assetIds.length === 0 && taskIds.length === 0 && assets.length === limit ? assets.at(-1)?.id || null : null,
      total,
    },
    assets: await Promise.all(orderedAssets.map(async (asset) => {
      const task = taskIdsParam !== null ? tasks.find((item) => item.targetId === asset.id) : latestTask.get(asset.id)
      const storageKey = extractStorageKey(asset.resultUrl)
      return {
        ...asset,
        businessSource: generationSource(asset),
        modelId: publicHistoryModelId(asset.modelId),
        params: asset.params && typeof asset.params === 'object' && !Array.isArray(asset.params)
          ? Object.fromEntries(Object.entries(asset.params).filter(([key]) => key !== 'externalTaskId'))
          : asset.params,
        url: storageKey ? await getSignedUrl(storageKey, 3600) : asset.resultUrl,
        errorMessage: asset.errorMessage ? publicTaskError(null, specificFailure(asset.errorMessage, task?.errorMessage))?.message || null : null,
        materialMetadata: asset.materialId ? materialMetadata.get(asset.materialId) || null : null,
        task: task ? {
          id: task.id,
          status: task.status,
          progress: task.progress,
          cgtid: publicGenerationTaskId(task.externalId),
          errorCode: task.errorCode ? publicTaskError(task.errorCode, null)?.code || null : null,
          errorMessage: task.errorMessage ? publicTaskError(task.errorCode, task.errorMessage)?.message || null : null,
          costPoints: taskCostPoints(task.billingInfo, task.status),
        } : null,
      }
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } })
})
