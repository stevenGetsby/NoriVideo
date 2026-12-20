import { NextRequest, NextResponse } from 'next/server'
import { isErrorResponse, requireTeamManagerAuth } from '@/lib/api-auth'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { changeTeamInvite } from '@/lib/team/invite-codes'
import { inviteHistory } from '@/lib/team/invite-policy'

export const GET = apiHandler(async (_request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const auth = await requireTeamManagerAuth()
  if (isErrorResponse(auth)) return auth
  return NextResponse.json(await inviteHistory(auth.session.user.actorId || auth.session.user.id, (await context.params).id), { headers: { 'Cache-Control': 'private, no-store' } })
})

export const PATCH = apiHandler(async (
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) => {
  const authResult = await requireTeamManagerAuth()
  if (isErrorResponse(authResult)) return authResult

  const { id } = await context.params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  if (body?.action !== 'pause' && body?.action !== 'resume' && body?.action !== 'revoke') {
    throw new ApiError('INVALID_PARAMS', { message: '请指定暂停、恢复或撤销操作。' })
  }

  const workspaceOwnerId = authResult.session.user.actorId || authResult.session.user.id
  const updated = await changeTeamInvite(workspaceOwnerId, id, body.action)
  return NextResponse.json({ success: true, inviteCode: updated })
})
