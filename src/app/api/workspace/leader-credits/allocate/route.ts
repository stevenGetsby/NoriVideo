import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError, getIdempotencyKey } from '@/lib/api-errors'
import { forbidden, isErrorResponse, requireUserAuth } from '@/lib/api-auth'
import { TEAM_BATCH_LIMIT } from '@/lib/account/team-limits'
import { allocateLeaderPointsBulk, CreditLedgerError } from '@/lib/billing/credit-ledger'
import { logInfo } from '@/lib/logging/core'

export const POST = apiHandler(async (request: NextRequest) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult

  const leaderUserId = authResult.session.user.actorId || authResult.session.user.id
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

  if (!Number.isSafeInteger(body.points) || Number(body.points) <= 0 || Number(body.points) > 2_000_000_000) {
    throw new ApiError('INVALID_PARAMS', { message: '积分必须是 1–2000000000 的整数。' })
  }
  if (!Array.isArray(body.userIds) || body.userIds.some((id) => typeof id !== 'string' || !id.trim())) {
    throw new ApiError('INVALID_PARAMS', { message: '请选择要分配积分的成员。' })
  }
  const userIds = Array.from(new Set(body.userIds.map((id) => id.trim())))
  if (userIds.length < 1 || userIds.length > TEAM_BATCH_LIMIT) {
    throw new ApiError('INVALID_PARAMS', { message: `一次请选择 1–${TEAM_BATCH_LIMIT} 名成员。` })
  }
  if (body.note !== undefined && body.note !== null && (typeof body.note !== 'string' || body.note.trim().length > 200)) {
    throw new ApiError('INVALID_PARAMS', { message: '备注不能超过 200 个字符。' })
  }
  const requestedKey = body.idempotencyKey ?? getIdempotencyKey(request)
  if (typeof requestedKey !== 'string' || !requestedKey.trim() || requestedKey.trim().length > 64) {
    throw new ApiError('INVALID_PARAMS', { message: '请求编号不能为空且不能超过 64 个字符。' })
  }
  const idempotencyKey = requestedKey.trim()
  const note = typeof body.note === 'string' ? body.note.trim() || null : null

  try {
    const result = await allocateLeaderPointsBulk({
      leaderUserId,
      targetUserIds: userIds,
      points: Number(body.points),
      idempotencyKey,
      note,
    })
    logInfo('[LeaderCredits] 组长积分分发完成', {
      leaderUserId,
      count: userIds.length,
      points: Number(body.points),
      idempotencyKey,
    })
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    if (error instanceof CreditLedgerError) {
      if (error.code === 'ACCOUNT_NOT_FOUND') return forbidden(error.message)
      if (error.code === 'INSUFFICIENT_POINTS') {
        throw new ApiError('INSUFFICIENT_BALANCE', {
          message: error.message,
          required: Number(body.points) * userIds.length,
        })
      }
      throw new ApiError('INVALID_PARAMS', { message: error.message })
    }
    throw error
  }
})
