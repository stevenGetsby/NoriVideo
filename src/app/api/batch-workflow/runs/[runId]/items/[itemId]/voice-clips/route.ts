import { NextRequest } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { requireUserAuth, isErrorResponse } from '@/lib/api-auth'
import { getWorkspaceActor, isProjectHiddenFromActor } from '@/lib/collaboration/access'
import { setAccountActorContext } from '@/lib/account/request-context'
import { workflowJson } from '@/lib/batch-workflow/workflow-response'
import { getBatchRunById } from '@/lib/batch-workflow/service'
import { extractWorkflowVoiceClip, parseVoiceClipRequest } from '@/lib/batch-workflow/voice-clips'

export const runtime = 'nodejs'
export const maxDuration = 120

export const POST = apiHandler(async (
  request: NextRequest,
  context: { params: Promise<{ runId: string; itemId: string }> },
) => {
  const auth = await requireUserAuth()
  if (isErrorResponse(auth)) return auth
  const actor = getWorkspaceActor(auth.session)
  setAccountActorContext(actor.actorId, actor.workspaceOwnerId)
  const { runId, itemId } = await context.params
  const run = await getBatchRunById({ workspaceOwnerId: actor.workspaceOwnerId, runId, includeItems: false })
  if (!run) throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权操作。' })
  if (await isProjectHiddenFromActor(actor, run.projectId)) {
    throw new ApiError('FORBIDDEN', { message: '当前账号无权操作该工作流。' })
  }
  const clip = parseVoiceClipRequest(await request.json().catch(() => null))
  const result = await extractWorkflowVoiceClip({ ...clip, runId, itemId,
    workspaceOwnerId: actor.workspaceOwnerId, actorId: actor.actorId })
  return workflowJson(auth.session, result)
})
