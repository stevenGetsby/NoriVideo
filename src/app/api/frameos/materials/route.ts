import { mayTrash } from '@/lib/account/member-controls'
import { materialCreators, creatorDisplay } from '@/lib/frameos/material-creator'
import { requireCanvasInProject } from '@/lib/canvas/access'
import { mountedPersonalScope } from '@/lib/frameos/inherit-scope'
import { canvasMaterialWhere } from '@/lib/frameos/canvas-material-scope'
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { ApiError, apiHandler } from '@/lib/api-errors'
import { isErrorResponse, requireProjectAuthLight, requireUserAuth, requireUserPermission } from '@/lib/api-auth'
import { prisma } from '@/lib/prisma'
import { uploadFrameosMaterial } from '@/lib/frameos/material-upload'
import { hasAccountPermissions, isWorkspaceOwnerRole } from '@/lib/account/permissions'
import { getWorkspaceActor, projectReadScopeWhere, workspaceUserWhere } from '@/lib/collaboration/access'
import { resolveCanvasAssetProjectIds, resolveProjectAssetScope } from '@/lib/frameos/project-asset-scope'
import { extractStorageKey, getSignedUrl } from '@/lib/storage'
import { PERSONAL_MATERIAL_PROJECT_ID } from '@/lib/frameos/material-ownership'
import { characterVoiceMaterialId } from '@/lib/frameos/character-voice-reference'
import { supersededByMaterialId } from '@/lib/frameos/material-supersede'
import { collapseInheritedDuplicates } from '@/lib/frameos/material-inherit'
import { resolveFrameosVoiceIds, frameosAssetCategoryWhere, frameosMissingVoiceWhere, readFrameosVisibleMaterialPage } from '@/lib/frameos/material-list-query'
import {
  syncGeneratedImagesToMaterialLibrary,
  type FrameosMaterialType,
} from '@/lib/frameos/material-service'

const ALLOWED_TYPES = new Set<FrameosMaterialType>(['image', 'video', 'audio', 'model3d'])
import { unusedMaterialIds } from '@/lib/frameos/workflow-media-trash'
import { generationSource } from '@/lib/frameos/generation-source'

const ALLOWED_SOURCES = new Set(['toolbox', 'canvas', 'batch_workflow', 'creative', 'production', 'upload'])
const ACCOUNT_MATERIAL_PROJECT_IDS = ['global', 'global-asset-hub'] as const

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function normalizeType(value: string | null): FrameosMaterialType | null {
  return value && ALLOWED_TYPES.has(value as FrameosMaterialType)
    ? value as FrameosMaterialType
    : null
}

function dateFilter(value: string | null): Date | null {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed : null
}

export const GET = apiHandler(async (request: NextRequest) => {
  const params = request.nextUrl.searchParams
  const projectId = cleanText(params.get('projectId'))
  const scopedProjectId = projectId && projectId !== PERSONAL_MATERIAL_PROJECT_ID && !ACCOUNT_MATERIAL_PROJECT_IDS.includes(projectId as typeof ACCOUNT_MATERIAL_PROJECT_IDS[number])
    ? projectId
    : ''
  const requestedScope = cleanText(params.get('scope'))
  const currentProject = requestedScope === 'current-project'
  if (currentProject && !scopedProjectId) {
    throw new ApiError('INVALID_PARAMS', { message: '请选择画布所属作品。' })
  }
  const authResult = scopedProjectId
    ? await requireProjectAuthLight(scopedProjectId)
    : await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  const { session } = authResult
  const actor = getWorkspaceActor(session)
  const forCanvas = cleanText(params.get('forCanvas'))
  if (params.has('forCanvas') && (!forCanvas || !scopedProjectId)) throw new ApiError('INVALID_PARAMS')
  if (forCanvas) await requireCanvasInProject(forCanvas, scopedProjectId!)
  const workId = forCanvas ? '' : cleanText(params.get('workId'))
  const assetScope = workId && !currentProject ? await resolveProjectAssetScope(session, { workId, projectId: scopedProjectId }) : null
  const available = params.get('available') === '1'
  const scope = ['personal', 'project', 'all'].includes(cleanText(params.get('scope'))) ? cleanText(params.get('scope')) : 'all'
  const personal = scope === 'personal' || projectId === PERSONAL_MATERIAL_PROJECT_ID
  const accountOnly = requestedScope === 'account'
  if (accountOnly && (projectId || workId || forCanvas)) throw new ApiError('INVALID_PARAMS')
  const shared = currentProject || scope === 'project' || accountOnly
  const type = normalizeType(params.get('type'))
  const requestedSource = cleanText(params.get('source'))
  const source = ALLOWED_SOURCES.has(requestedSource) ? requestedSource : ''
  const query = cleanText(params.get('query'))
  const canvasId = cleanText(params.get('canvasId'))
  const requestedCategory = cleanText(params.get('category'))
  const category = ['character', 'location', 'prop', 'shot', 'other', 'voice', 'missingVoice'].includes(requestedCategory)
    ? requestedCategory
    : ''
  const deduplicate = params.get('deduplicate') === '1'
  const pageVersion = cleanText(params.get('pageVersion'))
  const requestedSort = cleanText(params.get('sort'))
  const creator = cleanText(params.get('creator'))
  const creatorExact = params.get('creatorExact') === '1'
  const createdFrom = dateFilter(params.get('createdFrom'))
  const createdTo = dateFilter(params.get('createdTo'))
  const favorite = params.get('favorite') === '1'
  const deleted = params.get('state') === 'deleted'
  const limitRaw = Number(params.get('limit') || 200)
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.floor(limitRaw))) : 200
  const rawCursor = cleanText(params.get('cursor'))
  const cursorParts = pageVersion ? rawCursor.split(':') : []
  const cursor = pageVersion ? cursorParts.slice(4).join(':') : rawCursor
  const cursorCreatedAt = pageVersion && cursorParts.length >= 5 ? dateFilter(cursorParts.slice(1, 4).join(':')) : null
  if (pageVersion && rawCursor && (!cursorCreatedAt || !cursor || !/^\d+$/.test(cursorParts[0]))) {
    throw new ApiError('INVALID_PARAMS', { message: '素材分页游标无效，请刷新后重试。' })
  }
  const ascending = requestedSort === 'oldest'
  const offset = pageVersion ? Number(cursorParts[0]) : 0
  const categoryConditions = category && !['voice', 'missingVoice'].includes(category)
    ? [frameosAssetCategoryWhere(category as Parameters<typeof frameosAssetCategoryWhere>[0])]
    : []
  const voiceWhere = category === 'voice' ? { type: 'audio' } : null

  const canSyncWorkspace = isWorkspaceOwnerRole(session.user.role)
  const canSyncScopedProject = Boolean(scopedProjectId)
    && hasAccountPermissions({ role: session.user.role, permissions: session.user.permissions }, ['assetWrite'])
  if (!forCanvas && !deleted && params.get('sync') === '1' && (canSyncWorkspace || canSyncScopedProject)) {
    await syncGeneratedImagesToMaterialLibrary({
      userId: actor.workspaceOwnerId,
      projectId: projectId || null,
    })
  }

  const [readableProjects, workspaceUsers] = await Promise.all([
    prisma.project.findMany({
      where: projectReadScopeWhere(session),
      select: { id: true, name: true, workId: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    }),
    prisma.user.findMany({
      where: workspaceUserWhere(actor.workspaceOwnerId),
      select: { id: true, name: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  ])
  const workspaceUserIds = workspaceUsers.map((user) => user.id)
  const workspaceUserNames = new Map(workspaceUsers.map((user) => [user.id, user.name]))
  const creatorId = params.get('creatorId') === 'me' ? actor.actorId : cleanText(params.get('creatorId'))
  const matchingCreatorUserIds = creatorId ? [creatorId] : creator
    ? workspaceUsers
      .filter((user) => creatorExact
        ? user.name.trim() === creator
        : user.name.toLocaleLowerCase().includes(creator.toLocaleLowerCase()))
      .map((user) => user.id)
    : []
  // The canvas projectId identifies a work. Derive its parent from ACL-readable
  // rows so automatic matching cannot widen to unrelated projects or libraries.
  const currentWork = currentProject || forCanvas ? readableProjects.find((project) => project.id === scopedProjectId) : undefined
  if ((currentProject || forCanvas) && !currentWork) throw new ApiError('NOT_FOUND', { message: '作品不存在或当前账号无权访问。' })
  const matchingProjectIds = currentWork ? await resolveCanvasAssetProjectIds(session, currentWork) : null
  const projectIds = matchingProjectIds ?? (personal
    ? [PERSONAL_MATERIAL_PROJECT_ID]
    : assetScope?.projectIds
    || (projectId
    ? (available && !shared
      ? Array.from(new Set([...readableProjects.map((project) => project.id), ...ACCOUNT_MATERIAL_PROJECT_IDS]))
      : [projectId])
    : [...readableProjects.map((project) => project.id), ...ACCOUNT_MATERIAL_PROJECT_IDS]))
  const onlyWork = cleanText(params.get('onlyWork'))
  if (forCanvas && onlyWork && !projectIds.includes(onlyWork)) throw new ApiError('NOT_FOUND')
  const mounted = forCanvas ? (await prisma.canvasNode.findMany({where:{canvasId:forCanvas},select:{data:true}})).flatMap(n=>{
    const id=cleanText((n.data as Record<string,unknown>|null)?.materialId);return id?[id]:[]
  }) : []
  const canvasAccess = forCanvas ? canvasMaterialWhere(workspaceUserIds,actor.actorId,projectIds,forCanvas,'all',mounted) : null
  // Keep exact work queries strict. Aggregate reads must authorize each branch
  // independently, since the virtual personal library is never a readable work.
  const sharedIds = accountOnly ? [...ACCOUNT_MATERIAL_PROJECT_IDS]
    : scope === 'project' && !projectId ? projectIds.filter(id => !ACCOUNT_MATERIAL_PROJECT_IDS.some(key => key === id))
    : projectIds
  const privateRows = { projectId: PERSONAL_MATERIAL_PROJECT_ID, personalOwnerId: actor.actorId }
  const sharedRows = { projectId: { in: sharedIds }, personalOwnerId: null }
  const exactWork = Boolean(projectId || workId) && requestedScope !== 'all' && !available
  const inheritScope = params.get('inherit') === '1' && scopedProjectId && scope === 'project' && !forCanvas && !workId && !deleted && !currentProject
    ? await mountedPersonalScope(prisma, scopedProjectId, actor.actorId) : null
  const scopeWhere: Prisma.FrameosMaterialWhereInput = forCanvas ? {
    ...canvasMaterialWhere(workspaceUserIds,actor.actorId,projectIds,forCanvas,currentProject ? 'project' : scope,mounted),
    ...(onlyWork ? {projectId:onlyWork} : {}),
    deletedAt: deleted ? { not: null } : null,
    status: 'ready',
  } : {
    userId: { in: workspaceUserIds },
    ...(inheritScope ? { OR: [{ projectId: scopedProjectId!, personalOwnerId: null }, inheritScope], status: 'ready' }
      : personal ? privateRows : shared || exactWork ? sharedRows : { OR: [sharedRows, privateRows] }),
    deletedAt: deleted ? { not: null } : null,
  }
  // Keep the storage/ACL source stable. Resolve legacy generation links before paging.
  const byGeneration = ['toolbox','canvas','batch_workflow'].includes(source)
  async function linkedSources(ids?:string[]) {
    const result = new Map<string,ReturnType<typeof generationSource>>()
    if (!workspaceUserIds.length || (ids && !ids.length)) return result
    const links = await prisma.$queryRaw<Array<{materialId:string; businessSource:string}>>(Prisma.sql`
      SELECT materialId, CASE WHEN source='batch_workflow'
        OR COALESCE(NULLIF(params->>'$.batchRunId','null'),'') <> ''
        OR COALESCE(NULLIF(params->>'$.batchItemId','null'),'') <> '' THEN 'batch_workflow'
        WHEN source='canvas' OR COALESCE(NULLIF(params->>'$.canvasId','null'),'') <> '' THEN 'canvas'
        ELSE 'toolbox' END AS businessSource
      FROM frameos_toolbox_assets
      WHERE userId IN (${Prisma.join(workspaceUserIds)}) AND materialId IS NOT NULL
        ${ids ? Prisma.sql`AND materialId IN (${Prisma.join(ids)})` : Prisma.empty}
      HAVING businessSource <> 'toolbox'`)
    for (const link of links) result.set(link.materialId,generationSource({source:link.businessSource}))
    return result
  }
  const linked = byGeneration ? await linkedSources() : null
  const sourceIds = linked ? [...linked].filter(([,kind])=>source === 'toolbox' || source === kind).map(([id])=>id) : []
  const exported = { metadata:{ path:'$.originType', equals:'workflow-export' } }
  const generationWhere: Prisma.FrameosMaterialWhereInput = source === 'toolbox'
    ? { id:{notIn:sourceIds}, OR:[{metadata:{path:'$.originType',equals:Prisma.AnyNull}},{NOT:exported}] }
    : source === 'batch_workflow' ? { OR:[{id:{in:sourceIds}},exported] } : { id:{in:sourceIds} }
  const selectedCreators = creatorId || creator ? await materialCreators(workspaceUserIds, { actors: matchingCreatorUserIds }) : null
  const baseWhere: Prisma.FrameosMaterialWhereInput = {
    ...(type ? { type } : {}),
    ...(byGeneration ? { source:'toolbox' } : source ? { source } : {}),
    ...(favorite ? { isFavorited: true } : {}),
    ...(canvasId ? { metadata: { path: '$.canvasId', equals: canvasId } } : {}),
    ...(selectedCreators ? { id: { in: [...selectedCreators.keys()] } } : {}),
    ...(createdFrom || createdTo ? {
      createdAt: {
        ...(createdFrom ? { gte: createdFrom } : {}),
        ...(createdTo ? { lte: createdTo } : {}),
      },
    } : {}),
    ...(query || byGeneration ? { AND: [...(byGeneration ? [generationWhere] : []), ...(query ? [{ OR: [
      { title: { contains: query } },
      ...(readableProjects.length > 0
        ? [{ projectId: { in: readableProjects.filter((project) => project.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((project) => project.id) } }]
        : []),
    ] }] : [])] } : {}),
  }
  const missingVoiceWhere: Prisma.FrameosMaterialWhereInput = {
    AND: [scopeWhere, baseWhere, frameosAssetCategoryWhere('character'), { type: 'image' }],
  }
  const resolvedVoiceIds = category === 'missingVoice'
    ? await resolveFrameosVoiceIds(missingVoiceWhere, (args) => prisma.frameosMaterial.findMany(args), scopeWhere)
    : new Set<string>()
  let where: Prisma.FrameosMaterialWhereInput = {
    AND: [
      scopeWhere, baseWhere,
      ...categoryConditions,
      ...(voiceWhere ? [voiceWhere] : []),
      ...(category === 'missingVoice' ? [frameosAssetCategoryWhere('character'), { type: 'image' }, frameosMissingVoiceWhere(resolvedVoiceIds)] : []),
    ],
  }
  if (params.get('unused') === '1' && !deleted && !forCanvas) {
    const ids = await unusedMaterialIds(prisma, session, actor.workspaceOwnerId, where)
    where = { AND: [where, { id: { in: ids } }] }
  }
  const visiblePage = deduplicate ? null : await readFrameosVisibleMaterialPage({
    where, ascending, limit, cursor: cursor ? { id: cursor, createdAt: cursorCreatedAt } : undefined,
  }, (args) => prisma.frameosMaterial.findMany(args))
  const filteredMaterials = visiblePage ?? (await prisma.frameosMaterial.findMany({
    where,
    orderBy: [{ createdAt: ascending ? 'asc' : 'desc' }, { id: ascending ? 'asc' : 'desc' }],
    select: { id: true, projectId: true, createdAt: true, metadata: true },
  })).filter((material) => !supersededByMaterialId(material.metadata))
  const trashCount = await prisma.frameosMaterial.count({ where: { ...scopeWhere, deletedAt: { not: null } } })
  const pinnedIds = new Set(params.getAll('pinnedId').slice(0, 100))
  const allVisibleMaterials = deduplicate && !deleted
    ? collapseInheritedDuplicates(filteredMaterials.map((material) => ({ ...material, createdAt: material.createdAt.toISOString() })), scopedProjectId, pinnedIds)
    : filteredMaterials
  const filteredIds = allVisibleMaterials.map((material) => material.id)
  const pageMaterials = deduplicate ? allVisibleMaterials.slice(offset, offset + limit + 1) : allVisibleMaterials.slice(0, limit + 1)
  const materials = pageMaterials.slice(0, limit)
  const detailIds = materials.map((material) => material.id)
  const materialRows = visiblePage?.slice(0, limit)
    ?? await prisma.frameosMaterial.findMany({ where: { ...scopeWhere, id: { in: detailIds } } })
  const materialsById = new Map(materialRows.map((material) => [material.id, material]))
  const orderedMaterials = detailIds.map((id) => materialsById.get(id)).filter((material): material is NonNullable<typeof material> => Boolean(material))
  const pageCreators = selectedCreators ?? await materialCreators(workspaceUserIds, { page: detailIds })
  const origins = linked ?? await linkedSources(orderedMaterials.filter(m => m.source === 'toolbox').map(m => m.id))
  const realProjectIds = Array.from(new Set(orderedMaterials
    .map((material) => material.projectId)
    .filter((id) => id !== 'global' && id !== 'global-asset-hub' && id !== PERSONAL_MATERIAL_PROJECT_ID)))
  const readableProjectNames = new Map(readableProjects.map((project) => [project.id, project.name]))
  const missingProjectIds = realProjectIds.filter((id) => !readableProjectNames.has(id))
  const projects = missingProjectIds.length > 0
    ? await prisma.project.findMany({
      where: { ...projectReadScopeWhere(session), id: { in: missingProjectIds } },
      select: { id: true, name: true },
    })
    : []
  for (const project of projects) readableProjectNames.set(project.id, project.name)
  const voiceIds = [...new Set(orderedMaterials.map((material) => characterVoiceMaterialId(material.metadata)).filter((id): id is string => Boolean(id)))]
  const voices = voiceIds.length ? await prisma.frameosMaterial.findMany({
    where: { ...(canvasAccess || scopeWhere), id: { in: voiceIds }, type: 'audio', status: 'ready', deletedAt: null },
  }) : []
  const voicesById = new Map(voices.map((voice) => [voice.id, voice]))

  const nextMaterial = materials.at(-1)
  const nextCursor = materials.length === limit && pageMaterials.length > limit && nextMaterial
    ? pageVersion
      ? `${offset + limit}:${new Date(nextMaterial.createdAt).toISOString()}:${nextMaterial.id}`
      : nextMaterial.id
    : null
  const allVoiceIds = deduplicate
    ? (category === 'missingVoice'
      ? resolvedVoiceIds
      : await resolveFrameosVoiceIds(missingVoiceWhere, (args) => prisma.frameosMaterial.findMany(args), scopeWhere))
    : new Set<string>()
  const missingVoiceCandidates = deduplicate ? await prisma.frameosMaterial.count({
    where: { AND: [missingVoiceWhere, frameosMissingVoiceWhere(allVoiceIds)] },
  }) : 0

  return NextResponse.json({
    pagination: {
      nextCursor,
      ...(deduplicate ? { total: filteredIds.length, missingVoiceCount: missingVoiceCandidates } : {}),
    },
    projects: forCanvas ? readableProjects.filter(p=>projectIds.includes(p.id)) : readableProjects,
    creators: workspaceUsers
      .filter((user) => Boolean(user.name?.trim()))
      .map((user) => ({ id: user.id, name: user.name.trim() })),
    capabilities: {
      trash: {
        supported: true,
        count: trashCount,
        reason: null,
      },
    },
    materials: orderedMaterials.map((material) => ({
      ...material,
      businessSource: material.source === 'toolbox' ? ((material.metadata as {originType?:string}|null)?.originType === 'workflow-export' ? 'batch_workflow' : origins.get(material.id) || 'toolbox') : material.source,
      voice: (() => {
        const voice = voicesById.get(characterVoiceMaterialId(material.metadata) || '')
        if (!voice) return null
        const key = voice.storageKey || extractStorageKey(voice.resultUrl)
        return { materialId: voice.id, title: voice.title, url: key ? getSignedUrl(key, 3600) : voice.resultUrl }
      })(),
      canTrash: material.userId === actor.workspaceOwnerId && mayTrash(actor, material),
      canReturnToPersonal: material.type === 'image' && !material.personalOwnerId && !ACCOUNT_MATERIAL_PROJECT_IDS.some(id => id === material.projectId) && (material.metadata as Record<string,unknown>|null)?.assetAuthor === actor.actorId,
      canEdit: forCanvas ? Boolean(material.personalOwnerId===actor.actorId || (!material.personalOwnerId && (actor.isManagement || (material.metadata as Record<string,unknown>|null)?.assetAuthor===actor.actorId))) : !material.personalOwnerId || material.personalOwnerId === actor.actorId,
      personal: material.personalOwnerId === actor.actorId && material.projectId === PERSONAL_MATERIAL_PROJECT_ID,
      ...creatorDisplay(material, pageCreators, workspaceUserNames),
      storageKey: material.storageKey || extractStorageKey(material.resultUrl),
      url: (() => {
        const key = material.storageKey || extractStorageKey(material.resultUrl)
        return key ? getSignedUrl(key, 3600) : material.resultUrl
      })(),
      projectName: material.personalOwnerId === actor.actorId && material.projectId === PERSONAL_MATERIAL_PROJECT_ID
        ? '个人素材'
        : material.projectId === 'global' || material.projectId === 'global-asset-hub'
        ? '账号素材'
        : readableProjectNames.get(material.projectId) || '项目素材',
    })),
  })
})

export const POST = apiHandler(async (request: NextRequest) => {
  const authResult = await requireUserPermission(['assetWrite'])
  if (isErrorResponse(authResult)) return authResult
  return await uploadFrameosMaterial(request, authResult.session)
})
