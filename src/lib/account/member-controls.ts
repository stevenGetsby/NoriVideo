// Only explicit flags opt into viewer mode. Legacy role names and ['read']
// were historically used by creative members and must retain that meaning.
export const MEMBER_FLAGS = ['memberViewer', 'noMaterialTrash', 'sharedMaterialTrash', 'bulkMaterialTrash'] as const
export type MemberFlag = typeof MEMBER_FLAGS[number]
export type MemberControls = { viewer: boolean; trashOwn: boolean; trashShared: boolean; trashBulk: boolean }
export const defaultControls: MemberControls = { viewer: false, trashOwn: true, trashShared: false, trashBulk: false }

export function memberUntil(permissions: unknown): number | null {
  const flag = Array.isArray(permissions) && permissions.find(p => typeof p === 'string' && p.startsWith('memberUntil:'))
  if (!flag) return null
  const ms = Number(flag.slice('memberUntil:'.length))
  return Number.isFinite(new Date(ms).getTime()) ? ms : 0
}

export function memberTermExpired(permissions: unknown, now = Date.now()) {
  return (memberUntil(permissions) ?? Infinity) <= now
}

export function memberControls(permissions: unknown, now = Date.now()): MemberControls {
  const flags = Array.isArray(permissions) ? permissions : []
  const viewer = flags.includes('memberViewer') || memberTermExpired(flags, now)
  const trashOwn = !viewer && !flags.includes('noMaterialTrash')
  return { viewer, trashOwn, trashShared: trashOwn && flags.includes('sharedMaterialTrash'), trashBulk: trashOwn && flags.includes('bulkMaterialTrash') }
}

export function parseControls(value: unknown, leader: boolean): MemberControls | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const c = value as MemberControls
  if (Object.keys(c).length !== 4 || Object.keys(defaultControls).some(k => typeof c[k as keyof MemberControls] !== 'boolean')) return null
  if ((c.viewer && (leader || c.trashOwn)) || (!c.trashOwn && (c.trashShared || c.trashBulk))) return null
  return { viewer: c.viewer, trashOwn: c.trashOwn, trashShared: c.trashShared, trashBulk: c.trashBulk }
}

export function setControls(stored: unknown, c: MemberControls): string[] {
  const result: string[] = Array.isArray(stored) ? stored.filter(p => typeof p === 'string' && !MEMBER_FLAGS.some(flag => flag === p)) : []
  if (c.viewer) result.push('memberViewer')
  else if (!c.trashOwn) result.push('noMaterialTrash')
  else {
    if (c.trashShared) result.push('sharedMaterialTrash')
    if (c.trashBulk) result.push('bulkMaterialTrash')
  }
  return result
}

type Actor = { actorId: string; isManagement: boolean; projectLeader?: boolean; accountPermissions?: readonly string[] }
export function trashRights(actor: Actor) {
  const c = memberControls(actor.accountPermissions)
  const elevated = actor.isManagement || (actor.projectLeader && !c.viewer)
  return { own: !!elevated || c.trashOwn, shared: !!elevated || c.trashShared, bulk: !!elevated || c.trashBulk }
}

export function mayTrash(actor: Actor, material: { projectId: string; personalOwnerId?: string | null; metadata?: unknown }) {
  const rights = trashRights(actor)
  if (material.personalOwnerId) return rights.own && material.personalOwnerId === actor.actorId
  if (material.projectId === 'personal') return false
  const meta = material.metadata as Record<string, unknown> | null
  if (rights.own && !meta?.inheritedFrom && meta?.assetAuthor === actor.actorId) return true
  if (rights.own && meta?.originType === 'workflow-voice-clip' && meta.createdBy === actor.actorId) return true
  // Account-wide assets are outside project leadership. Reporting labels are not proof of ownership.
  if (['global', 'global-asset-hub'].includes(material.projectId)) return actor.isManagement
  return rights.shared
}
