import { NextRequest, NextResponse } from 'next/server'
import { workflowJson } from '@/lib/batch-workflow/workflow-response'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth, type AuthSession } from '@/lib/api-auth'
import { hasAccountPermissions, isManagementRole, normalizeAccountRole } from '@/lib/account/permissions'
import { setAccountActorContext } from '@/lib/account/request-context'
import { entryPermissions } from '@/lib/permissions/gallery-entry'
import { prisma } from '@/lib/prisma'
import { getWorkspaceActor, isProjectHiddenFromActor, requireProjectReader } from '@/lib/collaboration/access'
import {
  assertBatchRunPatchRevisionAndConcurrency,
  deleteBatchRun,
  getBatchRunById,
  getBatchRunWithStatusSync,
  updateBatchRun,
  updateBatchRunModelConfig,
  updateBatchRunStageConfig,
  validateBatchRunModelConfigPatchInput,
} from '@/lib/batch-workflow/service'
import {
  BATCH_RUN_MODE_VALUES,
  WORKFLOW_GATE_MODE_VALUES,
  isWorkflowStage,
  type BatchRunMode,
  type StageParams,
  type UpdateBatchRunInput,
  type WorkflowGateMode,
  type WorkflowModelConfig,
  type WorkflowStage,
  type WorkflowStageParamsMap,
} from '@/lib/batch-workflow/types'

const ALLOWED_PATCH_STATUSES = new Set(['paused', 'running', 'draft'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isWorkflowAdmin(session: AuthSession): boolean {
  const role = normalizeAccountRole(session.user.role)
  return isManagementRole(role) && hasAccountPermissions(session.user, ['admin'])
}

function validateStageParamsSkillSource(stageParams: Record<string, unknown>, label: string): void {
  if (
    stageParams.skillSource !== undefined
    && stageParams.skillSource !== 'skill_package'
    && stageParams.skillSource !== 'system_prompt'
  ) {
    throw new ApiError('INVALID_PARAMS', {
      message: `${label}.skillSource 无效，请选择标准 Skill 包或 System Prompt。`,
    })
  }
}

interface ParsedStageConfigPatch {
  stage: WorkflowStage
  patch: {
    skillId?: string | null
    skillSlug?: string | null
    gateMode?: WorkflowGateMode
    enabled?: boolean
    stageParams?: StageParams | null
  }
}

function parseSingleStageConfigPatch(raw: unknown, label: string): ParsedStageConfigPatch {
  if (!isPlainObject(raw)) {
    throw new ApiError('INVALID_PARAMS', { message: `${label} 必须为对象。` })
  }
  if (!isWorkflowStage(raw.stage)) {
    throw new ApiError('INVALID_PARAMS', { message: `${label}.stage 无效，必须为 5 个标准阶段之一。` })
  }
  const source = isPlainObject(raw.patch) ? raw.patch : raw
  if (source.skillId !== undefined && source.skillId !== null && typeof source.skillId !== 'string') {
    throw new ApiError('INVALID_PARAMS', { message: `${label}.skillId 必须为字符串或 null。` })
  }
  if (source.skillSlug !== undefined && source.skillSlug !== null && typeof source.skillSlug !== 'string') {
    throw new ApiError('INVALID_PARAMS', { message: `${label}.skillSlug 必须为字符串或 null。` })
  }
  if (
    source.gateMode !== undefined
    && !WORKFLOW_GATE_MODE_VALUES.includes(source.gateMode as WorkflowGateMode)
  ) {
    throw new ApiError('INVALID_PARAMS', { message: `${label}.gateMode 必须为 auto 或 manual_review。` })
  }
  if (source.enabled !== undefined && typeof source.enabled !== 'boolean') {
    throw new ApiError('INVALID_PARAMS', { message: `${label}.enabled 必须为布尔值。` })
  }
  if (source.stageParams !== undefined && source.stageParams !== null && !isPlainObject(source.stageParams)) {
    throw new ApiError('INVALID_PARAMS', { message: `${label}.stageParams 必须为对象或 null。` })
  }
  if (isPlainObject(source.stageParams)) {
    validateStageParamsSkillSource(source.stageParams, `${label}.stageParams`)
  }

  return {
    stage: raw.stage,
    patch: {
      ...(source.skillId !== undefined
        ? { skillId: typeof source.skillId === 'string' ? source.skillId.trim() || null : null }
        : {}),
      ...(source.skillSlug !== undefined
        ? { skillSlug: typeof source.skillSlug === 'string' ? source.skillSlug.trim() || null : null }
        : {}),
      ...(source.gateMode !== undefined ? { gateMode: source.gateMode as WorkflowGateMode } : {}),
      ...(source.enabled !== undefined ? { enabled: source.enabled as boolean } : {}),
      ...(source.stageParams !== undefined ? { stageParams: source.stageParams as StageParams | null } : {}),
    },
  }
}

export const GET = apiHandler(async (
  _request: NextRequest,
  context: { params: Promise<{ runId: string }> },
) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  const actor = getWorkspaceActor(authResult.session)
  const { runId } = await context.params

  const trimmedId = runId?.trim()
  if (!trimmedId) {
    throw new ApiError('INVALID_PARAMS', { message: '缺少 runId 参数。' })
  }

  const existing = await getBatchRunById({
    workspaceOwnerId: actor.workspaceOwnerId,
    runId: trimmedId,
    includeItems: false,
  })
  if (!existing) {
    throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权访问。' })
  }
  if (await isProjectHiddenFromActor(actor, existing.projectId)) {
    throw new ApiError('FORBIDDEN', { message: '当前账号无权访问该工作流所属作品。' })
  }

  const run = await getBatchRunWithStatusSync({
    workspaceOwnerId: actor.workspaceOwnerId,
    runId: trimmedId,
  })
  if (!run) {
    throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权访问。' })
  }

  return workflowJson(authResult.session, { run })
})

export const PATCH = apiHandler(async (
  request: NextRequest,
  context: { params: Promise<{ runId: string }> },
) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  const actor = getWorkspaceActor(authResult.session)
  setAccountActorContext(actor.actorId, actor.workspaceOwnerId)
  const { runId } = await context.params

  const trimmedId = runId?.trim()
  if (!trimmedId) {
    throw new ApiError('INVALID_PARAMS', { message: '缺少 runId 参数。' })
  }

  const existing = await getBatchRunById({
    workspaceOwnerId: actor.workspaceOwnerId,
    runId: trimmedId,
    includeItems: false,
  })
  if (!existing) {
    throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权操作。' })
  }
  if (await isProjectHiddenFromActor(actor, existing.projectId)) {
    throw new ApiError('FORBIDDEN', { message: '当前账号无权操作该工作流所属作品。' })
  }

  const body = await request.json().catch(() => null)
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_PARAMS', { message: '请求体必须为有效的 JSON 对象。' })
  }

  if (
    body.expectedRevision !== undefined
    && (typeof body.expectedRevision !== 'number'
      || !Number.isInteger(body.expectedRevision)
      || body.expectedRevision < 0)
  ) {
    throw new ApiError('INVALID_PARAMS', { message: 'expectedRevision 必须为非负整数。' })
  }
  if (body.itemId !== undefined && body.itemId !== null && (typeof body.itemId !== 'string' || !body.itemId.trim())) {
    throw new ApiError('INVALID_PARAMS', { message: 'itemId 必须为非空字符串或 null。' })
  }

  const rawTitle = body.title !== undefined ? body.title : body.name
  if (rawTitle !== undefined) {
    await requireProjectReader(authResult.session, existing.projectId)
    if (!entryPermissions(actor, existing.createdById).canRename) {
      throw new ApiError('FORBIDDEN', { message: '只有批次创建者、所属项目组长或管理员可以重命名批次。' })
    }
    if (typeof rawTitle === 'string' && rawTitle.trim().length > 191) throw new ApiError('INVALID_PARAMS', { message: '批次标题不能超过 191 个字符。' })
  }
  if (rawTitle !== undefined && (typeof rawTitle !== 'string' || !rawTitle.trim())) {
    throw new ApiError('INVALID_PARAMS', { message: '批次标题不能为空。' })
  }
  if (body.runMode !== undefined && !BATCH_RUN_MODE_VALUES.includes(body.runMode as BatchRunMode)) {
    throw new ApiError('INVALID_PARAMS', { message: 'runMode 必须为 gated 或 auto。' })
  }
  if (body.status !== undefined && (typeof body.status !== 'string' || !ALLOWED_PATCH_STATUSES.has(body.status))) {
    throw new ApiError('INVALID_PARAMS', { message: 'status 仅支持 paused、running 或 draft。' })
  }
  if (body.modelConfig !== undefined && body.modelConfig !== null && !isPlainObject(body.modelConfig)) {
    throw new ApiError('INVALID_PARAMS', { message: 'modelConfig 必须为对象。' })
  }
  if (isPlainObject(body.modelConfig)) {
    validateBatchRunModelConfigPatchInput(body.modelConfig)
  }
  if (body.stageSkillOverrides !== undefined && body.stageSkillOverrides !== null && !isPlainObject(body.stageSkillOverrides)) {
    throw new ApiError('INVALID_PARAMS', { message: 'stageSkillOverrides 必须为对象。' })
  }
  if (body.stageGateOverrides !== undefined && body.stageGateOverrides !== null && !isPlainObject(body.stageGateOverrides)) {
    throw new ApiError('INVALID_PARAMS', { message: 'stageGateOverrides 必须为对象。' })
  }
  if (body.stageParams !== undefined && body.stageParams !== null && !isPlainObject(body.stageParams)) {
    throw new ApiError('INVALID_PARAMS', { message: 'stageParams 必须为对象。' })
  }
  if (isPlainObject(body.stageParams)) {
    for (const [stageKey, entry] of Object.entries(body.stageParams)) {
      if (!isWorkflowStage(stageKey)) {
        throw new ApiError('INVALID_PARAMS', { message: `stageParams 包含无效阶段：${stageKey}` })
      }
      if (entry !== undefined && entry !== null && !isPlainObject(entry)) {
        throw new ApiError('INVALID_PARAMS', { message: `stageParams.${stageKey} 必须为对象或 null。` })
      }
      if (isPlainObject(entry)) {
        validateStageParamsSkillSource(entry, `stageParams.${stageKey}`)
      }
    }
  }
  const boardMode = isPlainObject(body.stageParams) && isPlainObject(body.stageParams.storyboard)
    ? body.stageParams.storyboard.boardMode : undefined
  if (boardMode !== undefined && boardMode !== 'strict' && boardMode !== 'director' && boardMode !== 'free') {
    throw new ApiError('INVALID_PARAMS', { message: '无效的分镜编排模式。' })
  }
  if (
    isPlainObject(body.stageParams)
    && isPlainObject(body.stageParams.storyboard)
    && body.stageParams.storyboard.maxShotDurationSec !== undefined
    && body.stageParams.storyboard.maxShotDurationSec !== null
    && (typeof body.stageParams.storyboard.maxShotDurationSec !== 'number'
      || !Number.isFinite(body.stageParams.storyboard.maxShotDurationSec)
      || body.stageParams.storyboard.maxShotDurationSec <= 0
      || body.stageParams.storyboard.maxShotDurationSec > 60)
  ) {
    throw new ApiError('INVALID_PARAMS', { message: 'storyboard.maxShotDurationSec 必须为 1–60 之间的正数或 null。' })
  }

  const stagePatches: ParsedStageConfigPatch[] = []
  if (isPlainObject(body.stageSkillOverrides)) {
    for (const [stageKey, value] of Object.entries(body.stageSkillOverrides)) {
      if (!isWorkflowStage(stageKey)) {
        throw new ApiError('INVALID_PARAMS', { message: `stageSkillOverrides 包含无效阶段：${stageKey}` })
      }
      if (value === null || value === undefined || value === '') continue
      if (typeof value !== 'string') {
        throw new ApiError('INVALID_PARAMS', { message: `stageSkillOverrides.${stageKey} 必须为字符串。` })
      }
      const trimmed = value.trim()
      if (!trimmed) continue
      stagePatches.push({
        stage: stageKey,
        patch: { skillId: trimmed, skillSlug: trimmed },
      })
    }
  }
  if (body.stageConfigPatch !== undefined && body.stageConfigPatch !== null) {
    if (Array.isArray(body.stageConfigPatch)) {
      body.stageConfigPatch.forEach((entry, idx) => {
        stagePatches.push(parseSingleStageConfigPatch(entry, `stageConfigPatch[${idx}]`))
      })
    } else {
      stagePatches.push(parseSingleStageConfigPatch(body.stageConfigPatch, 'stageConfigPatch'))
    }
  }
  if (body.stage !== undefined) {
    stagePatches.push(parseSingleStageConfigPatch(body, 'stage'))
  }

  const hasSkillOverridePatch = stagePatches.some(
    (entry) => entry.patch.skillId !== undefined || entry.patch.skillSlug !== undefined,
  )
  if (hasSkillOverridePatch && !isWorkflowAdmin(authResult.session)) {
    throw new ApiError('FORBIDDEN', { message: '仅管理员可修改工作流阶段绑定的 Skill 配方。' })
  }

  if (body.expectedRevision !== undefined || isPlainObject(body.modelConfig)) {
    const runWithItems = await getBatchRunById({
      workspaceOwnerId: actor.workspaceOwnerId,
      runId: trimmedId,
      includeItems: true,
    })
    if (!runWithItems) {
      throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权操作。' })
    }
    assertBatchRunPatchRevisionAndConcurrency({
      run: runWithItems,
      ...(typeof body.expectedRevision === 'number' ? { expectedRevision: body.expectedRevision } : {}),
      ...(typeof body.itemId === 'string' && body.itemId.trim() ? { itemId: body.itemId.trim() } : {}),
      modelConfigPatch: isPlainObject(body.modelConfig) ? (body.modelConfig as Partial<WorkflowModelConfig>) : null,
    })
  }

  // A card rename must never write a stale run status or generation configuration.
  if (typeof rawTitle === 'string' && Object.keys(body).length === 1) {
    const result = await prisma.batchRun.updateMany({
      where: { id: trimmedId, deletedAt: null, userId: actor.workspaceOwnerId, projectId: existing.projectId, createdById: existing.createdById },
      data: { title: rawTitle.trim() },
    })
    if (!result.count) throw new ApiError('CONFLICT', { message: '工作流已变化，请刷新后重试。' })
    const renamed = await getBatchRunById({workspaceOwnerId: actor.workspaceOwnerId, runId: trimmedId, includeItems: true})
    if (!renamed) throw new ApiError('NOT_FOUND')
    return workflowJson(authResult.session, { run: renamed })
  }

  let run = null

  const hasBaseUpdate =
    rawTitle !== undefined
    || body.runMode !== undefined
    || body.status !== undefined
    || body.stageGateOverrides !== undefined
    || body.stageParams !== undefined

  if (hasBaseUpdate) {
    const input: UpdateBatchRunInput = {
      ...(rawTitle !== undefined ? { title: (rawTitle as string).trim() } : {}),
      ...(body.runMode !== undefined ? { runMode: body.runMode as BatchRunMode } : {}),
      ...(body.status !== undefined ? { status: body.status as 'paused' | 'running' | 'draft' } : {}),
      ...(body.stageGateOverrides !== undefined
        ? { stageGateOverrides: body.stageGateOverrides as Partial<Record<WorkflowStage, WorkflowGateMode>> | null }
        : {}),
      ...(body.stageParams !== undefined
        ? { stageParams: body.stageParams as WorkflowStageParamsMap | null }
        : {}),
    }
    run = await updateBatchRun({
      workspaceOwnerId: actor.workspaceOwnerId,
      actorId: actor.actorId,
      runId: trimmedId,
      input,
    })
  }

  if (isPlainObject(body.modelConfig)) {
    run = await updateBatchRunModelConfig({
      workspaceOwnerId: actor.workspaceOwnerId,
      actorId: actor.actorId,
      runId: trimmedId,
      modelConfig: body.modelConfig as Partial<WorkflowModelConfig>,
    })
  }

  for (const stagePatch of stagePatches) {
    run = await updateBatchRunStageConfig({
      workspaceOwnerId: actor.workspaceOwnerId,
      runId: trimmedId,
      stage: stagePatch.stage,
      patch: stagePatch.patch,
    })
  }

  if (!run) {
    run = await getBatchRunById({
      workspaceOwnerId: actor.workspaceOwnerId,
      runId: trimmedId,
      includeItems: true,
    })
    if (!run) {
      throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权操作。' })
    }
  }

  return workflowJson(authResult.session, { run })
})

export const DELETE = apiHandler(async (
  _request: NextRequest,
  context: { params: Promise<{ runId: string }> },
) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  const actor = getWorkspaceActor(authResult.session)
  const { runId } = await context.params

  const trimmedId = runId?.trim()
  if (!trimmedId) {
    throw new ApiError('INVALID_PARAMS', { message: '缺少 runId 参数。' })
  }

  const existing = await getBatchRunById({
    workspaceOwnerId: actor.workspaceOwnerId,
    runId: trimmedId,
    includeItems: true,
  })
  if (!existing) {
    throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权删除。' })
  }
  if (await isProjectHiddenFromActor(actor, existing.projectId)) {
    throw new ApiError('FORBIDDEN', { message: '当前账号无权删除该工作流批次。' })
  }

  await requireProjectReader(authResult.session, existing.projectId)
  if (!entryPermissions(actor, existing.createdById).canDelete) {
    throw new ApiError('FORBIDDEN', { message: '只有批次创建者或管理员可以删除批次。' })
  }
  if (existing.hasPendingAsyncTasks) throw new ApiError('CONFLICT', { message: '批次仍有生成任务，请同步任务状态后再移入回收站。' })
  const active = await prisma.task.findFirst({
    where: { projectId: existing.projectId, status: { in: ['queued', 'processing', 'running'] }, payload: { path: '$.batchRunId', equals: trimmedId } },
    select: { id: true },
  })
  if (active) throw new ApiError('CONFLICT', { message: '批次仍有排队或执行中的任务，请等待完成后再删除。' })
  const result = await deleteBatchRun({
    workspaceOwnerId: actor.workspaceOwnerId,
    runId: trimmedId,
  })

  return NextResponse.json({ ok: true, success: true, runId: result.id })
})
