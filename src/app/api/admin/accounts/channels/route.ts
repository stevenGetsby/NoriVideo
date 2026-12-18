import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireSuperAdminAuth } from '@/lib/api-auth'
import { prisma } from '@/lib/prisma'
import { channelReport, changeChannel } from '@/lib/invites/channel-report'
import { adjustmentScope } from '@/lib/billing/personal-adjustments'

export const GET = apiHandler(async (request: NextRequest) => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  const finance = request.nextUrl.searchParams.get('view') === 'finance'
  const result = finance
    ? {
        adjustments: await prisma.opsAuditLog.findMany({
          where: { scope: adjustmentScope },
          orderBy: { createdAt: 'desc' },
        }),
        accounts: await prisma.user.findMany({ select: { id: true, name: true } }),
      }
    : await channelReport()
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
})
export const POST = apiHandler(async (request: NextRequest) => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') throw new ApiError('INVALID_PARAMS')
  return NextResponse.json(await changeChannel(auth.session.user.actorId || auth.session.user.id, body))
})
