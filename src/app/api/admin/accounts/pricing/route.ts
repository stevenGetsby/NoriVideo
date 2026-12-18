import { NextRequest, NextResponse } from 'next/server'
import { apiHandler } from '@/lib/api-errors'
import { isErrorResponse, requireSuperAdminAuth } from '@/lib/api-auth'
import { priceDashboard, publishPrice, teamResults } from '@/lib/billing/enterprise-admin'

export const GET = apiHandler(async (request: NextRequest) => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  const operator = auth.session.user.actorId || auth.session.user.id
  const id = request.nextUrl.searchParams.get('results')
  return NextResponse.json(id ? await teamResults(operator, id) : await priceDashboard(operator), {
    headers: { 'Cache-Control': 'private, no-store' },
  })
})
export const POST = apiHandler(async (request: NextRequest) => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  return NextResponse.json(
    await publishPrice(auth.session.user.actorId || auth.session.user.id, await request.json().catch(() => null)),
  )
})
