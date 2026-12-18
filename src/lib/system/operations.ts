import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { ApiError } from '@/lib/api-errors'
import { currentWindow, maintenanceScope, noticeScope, releaseScope } from './maintenance'
import { draft, scan, transitions, publicNotice } from './moderation'
import { createHash } from 'node:crypto'
import { deriveAccountHierarchy } from '@/lib/account/hierarchy'

const action = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('window'),
      version: z.string(),
      phase: z.enum(['normal', 'notice', 'drain', 'offline']),
      scope: z.enum(['all', 'image', 'video', 'workflow', 'text', 'voice']),
      start: z.number().int().nonnegative(),
      minutes: z.number().int().min(1).max(180),
      lead: z.number().int().min(0).max(1440),
    })
    .strict(),
  z
    .object({
      action: z.literal('write'),
      id: z.string().uuid().optional(),
      revision: z.number().int(),
      content: draft,
    })
    .strict(),
  z
    .object({
      action: z.literal('transition'),
      step: z.enum(['submit', 'approve', 'reject', 'publish', 'withdraw', 'revise']),
      id: z.string().uuid(),
      revision: z.number().int(),
      reviewed: z.boolean(),
      confirm: z.boolean(),
    })
    .strict(),
  z.object({ action: z.literal('scan'), content: draft }).strict(),
])
function invalid(message: string): never {
  throw new ApiError('INVALID_PARAMS', { message })
}
function conflict(): never {
  throw new ApiError('CONFLICT', { message: '状态已变化，请刷新核对。' })
}
function digest(n: { title: string; body: string; audience: unknown; placements: unknown }) {
  const a = n.audience as { group: string; ids: string[] }
  return createHash('sha256')
    .update(JSON.stringify([n.title, n.body, a.group, a.ids, n.placements]))
    .digest('hex')
}
const users = {
  id: true,
  name: true,
  role: true,
  accountLayer: true,
  billingOrigin: true,
  workspaceOwnerId: true,
  parentAccountId: true,
  phoneHash: true,
}
export async function reader(id: string) {
  const user = await prisma.user.findFirst({ where: { id, status: 'active' }, select: users })
  if (!user) throw new ApiError('FORBIDDEN')
  return { id, workspaceOwnerId: user.workspaceOwnerId, ...deriveAccountHierarchy(user) }
}
export async function publishedFeed(id: string) {
  const subject = await reader(id)
  const rows = await prisma.productNotice.findMany({
    where: { state: 'published', publishedAt: { lte: new Date() } },
    orderBy: { publishedAt: 'desc' },
  })
  if (!rows.length) return []
  const events = await prisma.opsAuditLog.findMany({
    where: { scope: noticeScope, action: 'publish', targetId: { in: rows.map((n) => n.id) } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { targetId: true, afterJson: true },
  })
  const proofs = new Map<string, Array<{ revision: number; digest: string }>>()
  for (const e of events) {
    const proof = e.afterJson as { revision?: unknown; digest?: unknown } | null
    if (typeof proof?.revision !== 'number' || typeof proof?.digest !== 'string') continue
    const list = proofs.get(e.targetId) || []
    list.push({ revision: proof.revision, digest: proof.digest })
    proofs.set(e.targetId, list)
  }
  return rows.flatMap((row) => {
    const item = publicNotice(row, subject)
    if (!item) return []
    const expectedDigest = digest(row)
    const matched = proofs.get(row.id)?.some((p) => p.revision === row.revision && p.digest === expectedDigest)
    return matched ? [item] : []
  })
}
export async function consoleData() {
  const [maintenance, notes, history, tasks, accounts] = await Promise.all([
    currentWindow(),
    prisma.productNotice.findMany({ orderBy: { updatedAt: 'desc' } }),
    prisma.opsAuditLog.findMany({
      where: { scope: { in: [maintenanceScope, noticeScope, releaseScope] } },
      select: {
        id: true,
        operatorUserId: true,
        scope: true,
        action: true,
        targetId: true,
        createdAt: true,
        afterJson: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
    prisma.task.groupBy({
      by: ['type', 'status'],
      where: { status: { in: ['queued', 'running', 'processing'] } },
      _count: true,
    }),
    prisma.user.findMany({ where: { status: 'active' }, select: users, orderBy: { name: 'asc' } }),
  ])
  return {
    maintenance,
    notes: notes.map((n) => ({ ...n, risk: scan(n.title, n.body) })),
    history,
    tasks,
    accounts: accounts.map((u) => ({
      id: u.id,
      name: u.name,
      workspaceOwnerId: u.workspaceOwnerId,
      ...deriveAccountHierarchy(u),
    })),
  }
}
export async function manage(operatorUserId: string, input: unknown) {
  const parsed = action.safeParse(input)
  if (!parsed.success) invalid('请检查文本、发布范围、通知方式或维护时间。')
  const b = parsed.data
  if (b.action === 'scan') return { risk: scan(b.content.title, b.content.body) }
  return prisma.$transaction(
    async (tx) => {
      // Lock all platform administrators in stable order, including concurrent first writes.
      await tx.$queryRaw`SELECT id FROM user WHERE role='super_admin' ORDER BY id FOR UPDATE`
      if (
        !(await tx.user.findFirst({
          where: { id: operatorUserId, role: 'super_admin', status: 'active' },
          select: { id: true },
        }))
      )
        throw new ApiError('FORBIDDEN')
      if (b.action === 'window') {
        const old = await tx.opsAuditLog.findFirst({
          where: { scope: maintenanceScope, targetType: 'maintenance', targetId: 'site' },
          orderBy: { createdAt: 'desc' },
        })
        if ((old?.id || '') !== b.version) conflict()
        const now = Date.now(),
          start = b.start || now
        if (start < now - 60000 || start > now + 30 * 86400000) invalid('开始时间须在未来三十天内。')
        const window = {
          phase: b.phase,
          scope: b.phase === 'offline' ? 'all' : b.scope,
          start,
          end: start + b.minutes * 60000,
          lead: b.lead,
        }
        await tx.opsAuditLog.create({
          data: {
            operatorUserId,
            scope: maintenanceScope,
            targetType: 'maintenance',
            targetId: 'site',
            action: b.phase,
            afterJson: window,
            createdAt: new Date(Math.max(now, (old?.createdAt.getTime() || 0) + 1)),
          },
        })
        return { success: true }
      }
      const old = b.id ? await tx.productNotice.findUnique({ where: { id: b.id } }) : null
      if (b.id && (!old || old.revision !== b.revision)) conflict()
      let saved
      if (b.action === 'write') {
        if (old && old.state !== 'draft') conflict()
        const { title, body, audience } = b.content
        if (scan(title, body) === 'blocked') invalid('检测到敏感信息、链接或不支持的字符，禁止写入用户更新。')
        if (
          audience.ids.length &&
          (await tx.user.count({
            where: {
              id: { in: audience.ids },
              status: 'active',
              ...(audience.group === 'team' ? { accountLayer: 'team_admin', billingOrigin: 'b2b_managed' } : {}),
            },
          })) !== audience.ids.length
        )
          invalid('接收账号不可用或重复。')
        saved = old
          ? await tx.productNotice.update({
              where: { id: old.id, revision: b.revision },
              data: { ...b.content, revision: { increment: 1 } },
            })
          : await tx.productNotice.create({ data: b.content })
      } else {
        const [from, state] = transitions[b.step]
        if (!old || old.state !== from) conflict()
        const risk = scan(old.title, old.body)
        if (['submit', 'approve', 'publish'].includes(b.step) && risk === 'blocked')
          invalid('敏感内容禁止发布，请退回重写。')
        if (b.step === 'approve' && !b.reviewed) invalid('必须人工核对内容、受众和通知方式。')
        if (b.step === 'publish' && !b.confirm) invalid('请二次确认发布。')
        if (b.step === 'publish') {
          const payload = draft.safeParse({
            title: old.title,
            body: old.body,
            audience: old.audience,
            placements: old.placements,
          })
          if (!payload.success) invalid('内容或范围已失效，请退回重写。')
          const { ids, group } = payload.data.audience
          if (
            ids.length &&
            (await tx.user.count({
              where: {
                id: { in: ids },
                status: 'active',
                ...(group === 'team' ? { accountLayer: 'team_admin', billingOrigin: 'b2b_managed' } : {}),
              },
            })) !== ids.length
          )
            invalid('接收账号已变化，请重新审核。')
          const reviewed = await tx.opsAuditLog.findFirst({
            where: { scope: noticeScope, targetId: old.id, action: 'approve' },
            orderBy: { createdAt: 'desc' },
          })
          const proof = reviewed?.afterJson as { revision?: number; digest?: string } | null
          if (proof?.revision !== old.revision || proof.digest !== digest(old)) conflict()
        }
        saved = await tx.productNotice.update({
          where: { id: b.id, revision: b.revision, state: from },
          data: { state, revision: { increment: 1 }, ...(state === 'published' ? { publishedAt: new Date() } : {}) },
        })
      }
      await tx.opsAuditLog.create({
        data: {
          operatorUserId,
          scope: noticeScope,
          targetType: 'notice',
          targetId: saved.id,
          action: b.action === 'write' ? 'write' : b.step,
          afterJson: {
            digest: digest(saved),
            revision: saved.revision,
            state: saved.state,
            risk: scan(saved.title, saved.body),
            audience: saved.audience,
            placements: saved.placements,
          },
        },
      })
      return { success: true }
    },
    { isolationLevel: 'ReadCommitted' },
  )
}
