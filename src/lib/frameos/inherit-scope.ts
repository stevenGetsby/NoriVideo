import type { Prisma } from '@prisma/client'
import { PERSONAL_MATERIAL_PROJECT_ID } from './material-ownership'

// Resolve membership from persisted nodes, never from a client-supplied canvas list.
export async function mountedPersonalScope(db: Pick<Prisma.TransactionClient, 'canvasNode'>, projectId: string, actorId: string) {
  const nodes = await db.canvasNode.findMany({ where: { canvas: { projectId } }, select: { data: true } })
  const ids = new Set<string>()
  for (const { data } of nodes) {
    const id = (data as Record<string, unknown> | null)?.materialId
    if (typeof id === 'string' && id.trim()) ids.add(id.trim())
  }
  return { projectId: PERSONAL_MATERIAL_PROJECT_ID, personalOwnerId: actorId, id: { in: [...ids] } }
}

// Personal generation parameters and references must never be published with a copy.
export function sharedCopyMetadata(metadata: unknown, actorId: string) {
  const input = (metadata ?? {}) as Record<string, unknown>
  const keys = ['assetCategory', 'width', 'height', 'mimeType', 'sizeBytes', 'duration', 'durationSec', 'durationSeconds']
  return { ...Object.fromEntries(keys.filter(key => ['number', 'string'].includes(typeof input[key])).map(key => [key, input[key]])), assetAuthor: actorId, assetShared: true }
}
