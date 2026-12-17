import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth } from '@/lib/api-auth'
import { getWorkspaceActor, isProjectHiddenFromActor, projectReadWhere } from '@/lib/collaboration/access'
import { entryPermissions } from '@/lib/permissions/gallery-entry'
import { prisma } from '@/lib/prisma'
import { workflowGallery } from '@/lib/batch-workflow/gallery'

export const GET = apiHandler(async (request: NextRequest) => {
  const auth = await requireUserAuth()
  if (isErrorResponse(auth)) return auth
  return NextResponse.json(await workflowGallery(auth.session, request.nextUrl.searchParams))
})

export const POST = apiHandler(async (request: NextRequest) => {
  const auth = await requireUserAuth()
  if (isErrorResponse(auth)) return auth
  const actor = getWorkspaceActor(auth.session)
  const id = request.nextUrl.searchParams.get('restore')
  if (!id) throw new ApiError('INVALID_PARAMS')
  const where = { id, userId: actor.workspaceOwnerId, deletedAt: { not: null } }
  const row = await prisma.batchRun.findFirst({ where, select: { projectId: true, createdById: true } })
  if (!row || !entryPermissions(actor, row.createdById).canDelete || await isProjectHiddenFromActor(actor, row.projectId)) throw new ApiError('NOT_FOUND')
  const restored = await prisma.$transaction(async tx => {
    const project = await tx.project.findFirst({ where: { AND: [projectReadWhere(auth.session, row.projectId), { work: { deletedAt: null, workspaceOwnerId: actor.workspaceOwnerId } }] }, select: { id: true } })
    if (!project) throw new ApiError('NOT_FOUND')
    return tx.batchRun.updateMany({ where: { ...where, ...row }, data: { deletedAt: null } })
  })
  if (!restored.count) throw new ApiError('NOT_FOUND')
  return NextResponse.json({ restored: true })
})
