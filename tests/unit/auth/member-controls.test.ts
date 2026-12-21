import { describe, expect, it } from 'vitest'
import { defaultControls, mayTrash, memberControls, parseControls, setControls, trashRights } from '@/lib/account/member-controls'
import { effectiveAccountPermissions, hasAccountPermissions } from '@/lib/account/permissions'
import { canAccessProject, canAccessWork } from '@/lib/permissions/resolve'

const member = { actorId: 'me', isManagement: false }
const own = { projectId: 'project', metadata: { assetAuthor: 'me' } }
const shared = { projectId: 'project', metadata: { creatorId: 'me' } }

describe('explicit member rights', () => {
  it('expires even an elevated member at the boundary without changing stored rights', () => {
    const permissions = ['sharedMaterialTrash', 'bulkMaterialTrash', `memberUntil:${Date.now() - 1}`]
    expect(effectiveAccountPermissions('writer', permissions)).toEqual(['read', 'memberViewer'])
    expect(hasAccountPermissions({role:'writer', permissions}, ['assetWrite'])).toBe(false)
    expect(trashRights({...member, projectLeader:true, accountPermissions:permissions})).toEqual({ own:false, shared:false, bulk:false })
    expect(memberControls([`memberUntil:${Date.now() + 60000}`]).viewer).toBe(false)
    expect(memberControls(['memberUntil:invalid']).viewer).toBe(true)
  })

  it('keeps historical reviewer accounts creative unless explicitly changed', () => {
    expect(hasAccountPermissions({ role: 'reviewer', permissions: ['read'] }, ['assetWrite'])).toBe(true)
    const accountPermissions = effectiveAccountPermissions('reviewer', ['memberViewer'])
    const viewer = { ...member, accountPermissions }
    expect(accountPermissions).toEqual(['read', 'memberViewer'])
    expect(canAccessWork(viewer, 'projectCreate', { createdById: 'me' }, {})).toBe(false)
    expect(canAccessProject(viewer, 'projectManage', { createdById: 'me', work: { createdById: 'me' } }, {})).toBe(false)
    expect(mayTrash(viewer, own)).toBe(false)
  })
  it('distinguishes ownership from reporting labels and fails closed for missing attribution', () => {
    expect(mayTrash(member, own)).toBe(true)
    expect(mayTrash(member, { projectId: 'project', metadata: { originType: 'workflow-voice-clip', createdBy: 'me' } })).toBe(true)
    expect(mayTrash(member, shared)).toBe(false)
    expect(mayTrash(member, { projectId: 'project' })).toBe(false)
    expect(trashRights(member).bulk).toBe(false)
    expect(mayTrash({ ...member, accountPermissions: ['noMaterialTrash'] }, own)).toBe(false)
  })
  it('keeps bulk and shared rights separate, with personal libraries scoped to the owner', () => {
    const bulk = { ...member, accountPermissions: ['bulkMaterialTrash'] }
    const other = { ...member, accountPermissions: ['sharedMaterialTrash'] }
    expect(mayTrash(bulk, shared)).toBe(false)
    expect(trashRights(bulk).bulk).toBe(true)
    expect(mayTrash(other, shared)).toBe(true)
    expect(trashRights(other).bulk).toBe(false)
    for (const actor of [other, { ...member, projectLeader: true }, { ...member, isManagement: true }]) {
      expect(mayTrash(actor, { projectId: 'personal', personalOwnerId: 'someone-else' })).toBe(false)
      expect(mayTrash(actor, shared)).toBe(true)
    }
  })
  it('preserves unrelated restrictions and validates the full selection', () => {
    const c = { ...defaultControls, trashBulk: true }
    const stored = setControls(['deny:story-canvas', 'memberViewer'], c)
    expect(stored).toContain('deny:story-canvas')
    expect(memberControls(stored)).toEqual(c)
    expect(parseControls({ ...c, viewer: true }, false)).toBeNull()
    expect(parseControls({ ...c, trashOwn: false }, false)).toBeNull()
    expect(parseControls(c, false)).toEqual(c)
  })
})
