import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

// Display and reporting only. Never use creatorId to grant edit or billing rights.
// Copies can retain the original assetAuthor for permissions, not the copier's identity.
export const materialActorSql = Prisma.sql`CASE
  WHEN NULLIF(m.metadata->>'$.creatorId','') IS NOT NULL THEN m.metadata->>'$.creatorId'
  WHEN m.metadata->'$.inheritedFrom' IS NOT NULL THEN NULL
  ELSE COALESCE(NULLIF(m.metadata->>'$.assetAuthor',''),m.personalOwnerId)
END`

export async function materialCreators(workspaceIds: string[], scope: { page: string[] } | { actors: string[] }) {
  const ids = 'page' in scope ? scope.page : scope.actors.filter(id => workspaceIds.includes(id))
  if (!workspaceIds.length || !ids.length) return new Map<string,string>()
  // Fetch identifiers only. The caller must still apply the full material ACL before pagination.
  const rows = await prisma.$queryRaw<Array<{ id: string; actorId: string }>>(Prisma.sql`
    SELECT m.id, COALESCE(${materialActorSql},
      NULLIF(t.payload->>'$.meta.quotaUserId',''),
      CASE WHEN u.accountLayer='personal_user' THEN m.userId END
    ) COLLATE utf8mb4_unicode_ci AS actorId
    FROM frameos_materials m
    JOIN user u ON u.id=m.userId
    LEFT JOIN tasks t ON t.id=m.metadata->>'$.taskId' COLLATE utf8mb4_unicode_ci AND t.userId=m.userId
    WHERE m.userId IN (${Prisma.join(workspaceIds)})
    ${'page' in scope ? Prisma.sql`AND m.id IN (${Prisma.join(ids)})` : Prisma.empty}
    HAVING actorId IN (${Prisma.join('actors' in scope ? ids : workspaceIds)})`)
  return new Map(rows.map(row => [row.id, row.actorId]))
}

export function creatorDisplay(material: { id: string; ownerName?: string | null }, actors: Map<string,string>, names: Map<string,string>) {
  const id = actors.get(material.id)
  const current = id && names.get(id)
  return { creatorId: current ? id : null, ownerName: current || material.ownerName || null }
}
