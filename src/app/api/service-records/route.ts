import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { requireUserAuth, isErrorResponse } from '@/lib/api-auth'
import { ApiError, apiHandler } from '@/lib/api-errors'
import { reportPeriod } from '@/lib/workspace/report-period'
import { getWorkspaceActor } from '@/lib/collaboration/access'
import { buildServiceRecordsOverview } from '@/lib/workspace/service-records'

function parseLimit(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get('limit')
  if (!raw) return undefined
  const limit = Number.parseInt(raw, 10)
  return Number.isFinite(limit) ? limit : undefined
}

export const GET = apiHandler(async (request: NextRequest) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult

  const params = request.nextUrl.searchParams
  const period = params.has('from') || params.has('to') ? reportPeriod(params.get('from') || '', params.get('to') || '') : undefined
  if (period === null) throw new ApiError('INVALID_PARAMS', { message: '请检查报表日期范围。' })
  const actor = getWorkspaceActor(authResult.session)
  const needsProjectScope = !actor.isManagement || actor.storyCanvasRestricted === true
  const overview = await buildServiceRecordsOverview(authResult.session.user.id, {
    ...(period ? { reportPeriod: period } : {}),
    limit: parseLimit(request),
    actorId: authResult.session.user.actorId,
    ...(needsProjectScope ? { session: authResult.session } : {}),
  })
  return NextResponse.json(overview)
})
