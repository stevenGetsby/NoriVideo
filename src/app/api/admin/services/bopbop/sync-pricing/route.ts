import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireSuperAdminAuth } from '@/lib/api-auth'
import { getPlatformServiceConfigResponse } from '@/lib/platform-services'
import { buildRuntimeModelSummariesMap } from '@/lib/platform-services/route-pricing-summary'
import { bopGet, bopReport, syncBop } from '@/lib/providers/bopbop/pricing-sync'
import { sanitizePublicError } from '@/lib/errors/sanitize-public-error'
import { prisma } from '@/lib/prisma'
import { logInfo } from '@/lib/logging/core'

export const runtime = 'nodejs'
export const GET = apiHandler(async () => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  return NextResponse.json({ report: bopReport() }, { headers: { 'Cache-Control': 'no-store' } })
})
export const POST = apiHandler(async (req: NextRequest) => {
  const auth = await requireSuperAdminAuth()
  if (isErrorResponse(auth)) return auth
  const body = await req.json().catch(() => null)
  if (body?.action === 'inspect') {
    const id = String(body.id || '').trim()
    if (!/^(?:task_[A-Za-z0-9_-]{8,100}|[0-9a-f-]{36})$/i.test(id))
      throw new ApiError('INVALID_PARAMS', { message: '请输入有效的平台或上游任务 ID' })
    const task = await prisma.task.findFirst({
      where: {
        externalId: { startsWith: 'BOPBOP:VIDEO:' },
        ...(id.startsWith('task_') ? { AND: { externalId: { endsWith: ':' + id } } } : { id }),
      },
      select: { id: true, externalId: true, errorMessage: true, errorCode: true, status: true },
    })
    const upstream = task?.externalId?.split(':').pop()
    if (!task || !upstream || !/^task_[\w-]+$/.test(upstream))
      throw new ApiError('NOT_FOUND', { message: '未找到对应的视频任务' })
    const result = {
      id: task.id,
      upstream,
      status: task.status,
      code: task.errorCode,
      message: sanitizePublicError(task.errorMessage || ''),
    }
    try {
      const { data, requestId } = await bopGet('videos/' + encodeURIComponent(upstream))
      if (data?.id !== upstream) throw Error()
      const clean = (v: unknown) => (typeof v === 'string' ? sanitizePublicError(v).slice(0, 1000) : '')
      return NextResponse.json({
        ...result,
        live: true,
        status: clean(data.status),
        code: clean(data.error?.code) || result.code,
        message: clean(data.error?.message) || result.message,
        requestId: clean(data.request_id),
        queryId: clean(requestId),
      })
    } catch {
      return NextResponse.json({ ...result, live: false })
    }
  }
  if (body?.action !== 'sync') throw new ApiError('INVALID_PARAMS')
  const report = await syncBop(true).catch(() => {
    throw new ApiError('CONFLICT', { message: '同步进行中或无法更新报价文件，请稍后重试' })
  })
  if (!report) throw new ApiError('INVALID_PARAMS', { message: '请确认已保存 BOPBOP 官方地址和令牌' })
  logInfo('[PlatformServices] BOPBOP 报价同步', {
    audit: true,
    operatorUserId: auth.session.user.id,
    ok: !report.error,
    warnings: report.warnings.length,
  })
  return NextResponse.json({
    report,
    runtimeModelSummaries: buildRuntimeModelSummariesMap(getPlatformServiceConfigResponse().models),
  })
})
