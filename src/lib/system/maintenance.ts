import { AsyncLocalStorage } from 'node:async_hooks'
import { prisma } from '@/lib/prisma'
import { phaseAt, type WindowState } from './publication'
export const maintenanceScope = 'site_maintenance'
export const releaseScope = 'internal_release'
export const noticeScope = 'notice_review'
export async function currentWindow() {
  const row = await prisma.opsAuditLog.findFirst({
    where: { scope: maintenanceScope, targetType: 'maintenance', targetId: 'site' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, afterJson: true },
  })
  const window = row?.afterJson as WindowState | null
  return { version: row?.id || '', createdAt: row?.createdAt, window: window || null, phase: phaseAt(window) }
}
export async function availability() {
  const { window, phase } = await currentWindow()
  return phase === 'normal' || !window
    ? { phase: 'normal' as const }
    : { phase, scope: window.scope, start: window.start, end: window.end }
}
// Only the HTTP admission path is gated. Queued work, internal calls and settlement stay live.
export const admission = new AsyncLocalStorage<{ path: string; allowed?: boolean }>()
export function paused(w: WindowState | null, path: string, kind: string, now = Date.now()) {
  const phase = phaseAt(w, now)
  if (!w || phase === 'normal' || phase === 'notice') return false
  if (phase === 'offline' || w.scope === 'all') return true
  const normalized = kind.toLowerCase()
  const workflow = path.includes('/batch-workflow/') || /workflow|batch_workflow/.test(normalized)
  if (w.scope === 'workflow') return workflow
  const type = /video|lip.sync/.test(normalized)
    ? 'video'
    : /image|picture|draw/.test(normalized)
      ? 'image'
      : /voice|audio|speech/.test(normalized)
        ? 'voice'
        : /text|llm|script|analysis/.test(normalized)
          ? 'text'
          : null
  return !type || type === w.scope
}
export async function assertAdmission(kind: string) {
  const request = admission.getStore()
  if (!request || request.allowed) return
  const { window, phase } = await currentWindow()
  if (paused(window, request.path, kind)) {
    const { ApiError } = await import('@/lib/api-errors')
    const error = new ApiError('CONFLICT', {
      message: '系统正在升级，暂时无法提交新任务。请保留当前页面，恢复后手动提交。',
    })
    error.retryable = false
    throw error
  }
  if (phase === 'normal' || phase === 'notice') request.allowed = true
}
