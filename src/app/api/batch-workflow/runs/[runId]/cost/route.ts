import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth } from '@/lib/api-auth'
import { setAccountActorContext } from '@/lib/account/request-context'
import { getWorkspaceActor, isProjectHiddenFromActor } from '@/lib/collaboration/access'
import { prisma } from '@/lib/prisma'
import { getBatchRunById } from '@/lib/batch-workflow/service'
import { withCustomerPrice } from '@/lib/billing/enterprise-store'
import { buildRunCostSummary } from '@/lib/batch-workflow/cost-estimate'

export const GET = apiHandler(async (
  _request: NextRequest,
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

  const run = await getBatchRunById({
    workspaceOwnerId: actor.workspaceOwnerId,
    runId: trimmedId,
    includeItems: true,
  })
  if (!run) {
    throw new ApiError('NOT_FOUND', { message: '工作流批次不存在或无权访问。' })
  }
  if (await isProjectHiddenFromActor(actor, run.projectId)) {
    throw new ApiError('FORBIDDEN', { message: '当前账号无权查看该工作流批次的费用。' })
  }

  const items = run.items || []
  const taskIds = new Set<string>()
  for (const item of items) {
    for (const stageState of Object.values(item.stageStates || {})) {
      for (const taskId of stageState?.historicalTaskIds || []) {
        if (taskId) taskIds.add(taskId)
      }
      for (const taskId of stageState?.taskIds || []) {
        if (taskId) taskIds.add(taskId)
      }
    }
    for (const asset of item.stageOutputs.asset_extraction?.items || []) {
      if (asset.taskId) taskIds.add(asset.taskId)
      for (const version of asset.versions || []) if (version.taskId) taskIds.add(version.taskId)
    }
    for (const shot of item.stageOutputs.video_gen?.shots || []) {
      for (const take of shot.takes || []) if (take.taskId) taskIds.add(take.taskId)
    }
  }

  const tasks = taskIds.size > 0
    ? await prisma.task.findMany({
        where: {
          id: { in: Array.from(taskIds) },
          userId: actor.workspaceOwnerId,
        },
        select: { id: true, status: true, billingInfo: true },
      })
    : []

  const cost = await withCustomerPrice(actor.workspaceOwnerId,()=>buildRunCostSummary({ items, modelConfig: run.modelConfig, tasks }))
  const failed = tasks.filter(t=>t.status==='failed').map(t=>t.id)
  if (failed.length) {
    const freezes = await prisma.balanceFreeze.findMany({where:{userId:actor.workspaceOwnerId,taskId:{in:failed}},select:{taskId:true,status:true}})
    cost.rollbackTaskIds = failed.filter(id=>freezes.some(f=>f.taskId===id) && !freezes.some(f=>f.taskId===id && f.status!=='rolled_back'))
  }
  return NextResponse.json({cost})
})
