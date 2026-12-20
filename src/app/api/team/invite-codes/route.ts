import { NextRequest, NextResponse } from 'next/server'
import { isErrorResponse, requireTeamManagerAuth } from '@/lib/api-auth'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { createTeamInviteCode, listTeamInviteCodes } from '@/lib/team/invite-codes'

export const GET = apiHandler(async (request: NextRequest) => {
  const authResult = await requireTeamManagerAuth()
  if (isErrorResponse(authResult)) return authResult

  const workspaceOwnerId = authResult.session.user.actorId || authResult.session.user.id
  const data = await listTeamInviteCodes(workspaceOwnerId, request.nextUrl.searchParams)
  return NextResponse.json(
    { success: true, ...data },
    { headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
  )
})

export const POST = apiHandler(async (request: NextRequest) => {
  const authResult = await requireTeamManagerAuth()
  if (isErrorResponse(authResult)) return authResult

  const workspaceOwnerId = authResult.session.user.actorId || authResult.session.user.id
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('INVALID_PARAMS', { message: '请检查邀请码设置。' })

  const created = await createTeamInviteCode({
    workspaceOwnerId,
    createdByUserId: workspaceOwnerId,
    label: typeof body.label === 'string' ? body.label : null,
    maxUses: body.maxUses ?? 5,
    expiresInDays: body.expiresInDays ?? 7,
    defaultPointMode: body.defaultPointMode,
    memberControls: body.memberControls,
    projectLeader: body.projectLeader,
    sharedConfirmed: body.sharedConfirmed === true,
    leaderConfirmed: body.leaderConfirmed === true,
    workId: body.workId,
    memberDays: body.memberDays,
    defaultDailyLimit: body.defaultDailyLimit,
  })

  return NextResponse.json({ success: true, inviteCode: created }, { status: 201 })
})
