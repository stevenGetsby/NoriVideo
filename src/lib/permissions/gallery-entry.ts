import { isManagementRole } from '@/lib/account/permissions'

// Apply only after checking workspace and project visibility. Creative access
// alone does not grant control of a teammate's work or batch.
export function entryPermissions(
  actor: { actorId: string; isManagement: boolean; projectLeader?: boolean },
  createdById?: string | null,
) {
  const canDelete = actor.isManagement || Boolean(createdById && createdById === actor.actorId)
  return { canDelete, canRename: canDelete || actor.projectLeader === true }
}

export function viewerEntryPermissions(
  user: { id: string; role?: string; projectLeader?: boolean; workspaceOwnerId?: string | null } | undefined,
  createdById?: string | null,
) {
  if (!user?.id) return { canDelete: false, canRename: false }
  return entryPermissions(
    {
      actorId: user.id,
      isManagement: isManagementRole(user.role) || user.role === 'personal' || user.id === user.workspaceOwnerId,
      projectLeader: user.projectLeader,
    },
    createdById,
  )
}
