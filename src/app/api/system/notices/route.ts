import { NextResponse } from 'next/server'
import { apiHandler } from '@/lib/api-errors'
import { requireUserAuth, isErrorResponse } from '@/lib/api-auth'
import { publishedFeed } from '@/lib/system/operations'
export const GET = apiHandler(async () => {
  const auth = await requireUserAuth()
  if (isErrorResponse(auth)) return auth
  return NextResponse.json(
    { items: await publishedFeed(auth.session.user.actorId || auth.session.user.id) },
    { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } },
  )
})
