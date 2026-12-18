import { NextRequest, NextResponse } from 'next/server'
import { apiHandler } from '@/lib/api-errors'
import { requireSuperAdminAuth, isErrorResponse } from '@/lib/api-auth'
import { manage, consoleData } from '@/lib/system/operations'
export const GET = apiHandler(async () => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  return NextResponse.json(await consoleData(), { headers: { 'Cache-Control': 'private, no-store' } })
})
export const POST = apiHandler(async (req: NextRequest) => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  if (
    !req.headers.get('content-type')?.startsWith('application/json') ||
    req.headers.get('sec-fetch-site') === 'cross-site'
  )
    return new NextResponse(null, { status: 403 })
  return NextResponse.json(
    await manage(auth.session.user.actorId || auth.session.user.id, await req.json().catch(() => null)),
  )
})
