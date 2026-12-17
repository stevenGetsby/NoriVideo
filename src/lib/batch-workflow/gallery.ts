import type { Prisma } from '@prisma/client'
import type { AuthSession } from '@/lib/api-auth'
import { ApiError } from '@/lib/api-errors'
import { findHiddenProjectIds, getWorkspaceActor, projectParticipantWhere, projectReadScopeWhere, workspaceUserWhere } from '@/lib/collaboration/access'
import { entryPermissions } from '@/lib/permissions/gallery-entry'
import { prisma } from '@/lib/prisma'
import { WORKFLOW_STAGES, BATCH_RUN_STATUS_VALUES } from './types'

export async function workflowGallery(session: AuthSession, query: URLSearchParams) {
  const actor = getWorkspaceActor(session)
  const scope = query.get('scope') || 'mine'
  const team = actor.isManagement && session.user.role !== 'personal'
  if (scope === 'team' && !team) throw new ApiError('FORBIDDEN')
  const page = Number(query.get('page') || 1)
  const status = query.get('status') || ''
  const stage = query.get('stage') || ''
  const days = Number(query.get('days') || 0)
  if (!['mine','team','joined','trash'].includes(scope) || !Number.isInteger(page) || page < 1 || page > 100000 ||
      ![0,7,30,90].includes(days) || (stage && !WORKFLOW_STAGES.some(s => s === stage)) ||
      (status && !BATCH_RUN_STATUS_VALUES.some(s => s === status))) throw new ApiError('INVALID_PARAMS')
  const projects = await prisma.project.findMany({
    where: { AND: [projectReadScopeWhere(session), { work: { deletedAt: null, workspaceOwnerId: actor.workspaceOwnerId } },
      ...(scope === 'joined' ? [projectParticipantWhere(actor.actorId)] : [])] },
    select: { id: true, name: true, work: { select: { name: true } } },
  })
  const hidden = await findHiddenProjectIds(session, projects.map(p => p.id))
  const projectMap = new Map(projects.filter(p => !hidden.has(p.id)).map(p => [p.id, p]))
  const base: Prisma.BatchRunWhereInput = {
    userId: actor.workspaceOwnerId, projectId: { in: [...projectMap.keys()] },
    deletedAt: scope === 'trash' ? { not: null } : null,
    ...(scope === 'mine' || (scope === 'trash' && !actor.isManagement) ? { createdById: actor.actorId }
      : scope === 'joined' ? { createdById: { not: actor.actorId } } : {}),
  }
  const creators = await prisma.batchRun.findMany({ where: base, distinct: ['createdById'], select: { createdById: true } })
  const names = await prisma.user.findMany({ where: { ...workspaceUserWhere(actor.workspaceOwnerId), id: { in: creators.map(c => c.createdById) } }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  const q = query.get('q')?.trim().slice(0, 191) || ''
  const creator = query.get('creator')
  const where: Prisma.BatchRunWhereInput = { AND: [base, {
    ...(creator ? { createdById: creator } : {}), ...(status ? { status } : {}),
    ...(stage ? { items: { some: { currentStage: stage } } } : {}),
    ...(days ? { updatedAt: { gte: new Date(Date.now() - days * 86400000) } } : {}),
    ...(q ? { OR: [{ title: { contains: q } }, { projectId: { in: [...projectMap.values()].filter(p => `${p.work?.name} ${p.name}`.toLowerCase().includes(q.toLowerCase())).map(p => p.id) } }] } : {}),
  }] }
  const rows = await prisma.batchRun.findMany({ where, skip: (page - 1) * 24, take: 25,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, projectId: true, createdById: true, title: true, status: true, updatedAt: true, totalItems: true, completedItems: true },
  })
  return { team, names, more: rows.length > 24, entries: rows.slice(0,24).map(row => {
    const project = projectMap.get(row.projectId)
    return { ...row, ...entryPermissions(actor, row.createdById), group: [names.find(n => n.id === row.createdById)?.name || '原创建人', project?.work?.name, project?.name].filter(Boolean).join(' / ') }
  }) }
}
