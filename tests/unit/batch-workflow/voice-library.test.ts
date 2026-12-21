import { describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import type { AuthSession } from '@/lib/api-auth'
import type { WorkflowAssetItem } from '@/lib/batch-workflow/types'
import { resolveVoiceLibraryPlan, syncWorkflowVoice } from '@/lib/batch-workflow/voice-library'
import { requireMaterialProjectAccess } from '@/lib/frameos/material-access'

vi.mock('@/lib/frameos/material-access', () => ({ ACCOUNT_MATERIAL_PROJECT_IDS: new Set(['global']), requireMaterialProjectAccess: vi.fn() }))
function fixture() {
  const scope = { userId: 'ws', projectId: 'p', personalOwnerId: null, deletedAt: null, status: 'ready', updatedAt: new Date(10) }
  const image = (id: string, meta: Record<string, unknown>) => ({ ...scope, id, title: id, type: 'image', storageKey: `${id}.png`, metadata: { assetCategory: 'character', ...meta } })
  const rows = [image('main', { voiceMaterialId: 'old', assetAuthor: 'owner' }), image('look', { lookOf: 'main', lookVoice: 'inherit', voiceMaterialId: 'old' }),
    image('custom', { lookOf: 'main', lookVoice: 'independent', voiceMaterialId: 'other' }),
    { ...scope, id: 'clip', title: 'clip', type: 'audio', storageKey: 'clip.mp3', metadata: { originType: 'workflow-voice-clip', sourceRunId: 'run', sourceItemId: 'item' } }]
  const matches = (row: typeof rows[number], where: Record<string, unknown>) => Object.entries(where).every(([key, value]) =>
    key === 'metadata' ? Reflect.get(row.metadata, 'lookOf') === Reflect.get(value as object, 'equals') : Reflect.get(row, key) === value)
  const materials = {
    findFirst: vi.fn(async ({ where }) => rows.find((row) => matches(row, where))),
    findMany: vi.fn(async ({ where }) => rows.filter((row) => matches(row, where))),
    findUniqueOrThrow: vi.fn(async ({ where }) => rows.find((row) => matches(row, where))),
    create: vi.fn(async ({ data }) => { const row = { ...data, id: 'new', updatedAt: new Date(20) }; rows.push(row); return row }),
    updateMany: vi.fn(async ({ where, data }) => {
      const row = rows.find((entry) => matches(entry, where))
      if (row) Object.assign(row, data)
      return { count: row ? 1 : 0 }
    }),
  }
  const generated = { resultUrl: 'stored.png', params: { batchRunId: 'run', batchItemId: 'item', workflowAssetId: 'a', assetCategory: 'character' } }
  const tx = { opsAuditLog: { create: vi.fn() }, frameosMaterial: materials, frameosToolboxAsset: { findFirst: vi.fn(async () => generated) } } as unknown as Prisma.TransactionClient
  const ctx = { session: { user: { id: 'ws' } } as AuthSession, userId: 'ws', projectId: 'p', runId: 'run', itemId: 'item', revision: 1, voiceId: 'clip',
    asset: { id: 'a', name: 'A', kind: 'character', status: 'ready', materialId: 'main', versions: [], selectedVersionIndex: -1 } as unknown as WorkflowAssetItem }
  return { tx, rows, ctx, materials, generated }
}
describe('workflow voice library sync', () => {
  it.each(['main', 'look'])('updates the family through %s, retaining independent voices and unrelated metadata', async (id) => {
    const { tx, rows, ctx, materials } = fixture()
    ctx.asset.materialId = id
    const { plan } = await resolveVoiceLibraryPlan(tx, ctx)
    expect(plan).toMatchObject({ title: 'main', inherited: id === 'look', replace: true })
    expect(materials.updateMany).not.toHaveBeenCalled()
    await expect(syncWorkflowVoice(tx, ctx, { ...plan, replace: false })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(materials.updateMany).not.toHaveBeenCalled()
    expect(await syncWorkflowVoice(tx, ctx, plan)).toMatchObject({ materialId: id, voiceMaterialId: 'clip' })
    expect(rows[0].metadata).toMatchObject({ voiceMaterialId: 'clip', assetAuthor: 'owner' })
    expect(rows[1].metadata).toMatchObject({ voiceMaterialId: 'clip', lookVoice: 'inherit' })
    expect(rows[2].metadata).toMatchObject({ voiceMaterialId: 'other' })
  })
  it('only updates an explicitly chosen independent look', async () => {
    const { tx, rows, ctx } = fixture()
    ctx.asset.materialId = 'custom'
    await syncWorkflowVoice(tx, ctx, (await resolveVoiceLibraryPlan(tx, ctx)).plan)
    expect(rows[0].metadata).toMatchObject({ voiceMaterialId: 'old' })
    expect(rows[2].metadata).toMatchObject({ voiceMaterialId: 'clip', lookVoice: 'independent' })
  })
  it('registers a verified generated image once and links its selected version', async () => {
    const { tx, ctx, materials } = fixture()
    ctx.asset.versions = [{ status: 'ready', toolboxAssetId: 'tool', storageKey: 'stored.png' }] as WorkflowAssetItem['versions']
    ctx.asset.selectedVersionIndex = 0
    const { plan } = await resolveVoiceLibraryPlan(tx, ctx)
    expect(plan).toMatchObject({ create: true, replace: false })
    const asset = await syncWorkflowVoice(tx, ctx, plan)
    expect(asset.versions[0].materialId).toBe('new')
    expect(materials.create).toHaveBeenCalledWith({ data: expect.objectContaining({ storageKey: 'stored.png', metadata: expect.objectContaining({ voiceMaterialId: 'clip', assetCategory: 'character' }) }) })
    await expect(syncWorkflowVoice(tx, ctx, plan)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(materials.create).toHaveBeenCalledOnce()
  })
  it.each(['project', 'private', 'deleted', 'wrong clip', 'wrong item', 'no image', 'other category'])('blocks %s before any writes', async (reason) => {
    const { tx, ctx, rows, materials } = fixture()
    if (reason === 'project') rows[0].projectId = 'another'
    if (reason === 'private') Object.assign(rows[0], { personalOwnerId: 'member' })
    if (reason === 'deleted') Object.assign(rows[0], { deletedAt: new Date() })
    if (reason === 'wrong clip') rows[3].projectId = 'another'
    if (reason === 'wrong item') ctx.itemId = 'another'
    if (reason === 'no image') ctx.asset.materialId = null
    if (reason === 'other category') Object.assign(rows[0].metadata, { assetCategory: 'prop' })
    await expect(resolveVoiceLibraryPlan(tx, ctx)).rejects.toThrow()
    expect(materials.updateMany).not.toHaveBeenCalled()
  })
  it('binds a voice to an unvoiced role without prompting to replace anything', async () => {
    const { tx, ctx, rows } = fixture()
    Reflect.deleteProperty(rows[0].metadata, 'voiceMaterialId')
    const { plan } = await resolveVoiceLibraryPlan(tx, ctx)
    expect(plan).toMatchObject({ create: false, replace: false, classify: false })
    await syncWorkflowVoice(tx, ctx, plan)
    expect(rows[0].metadata).toMatchObject({ voiceMaterialId: 'clip' })
  })
  it.each(['external', 'wrong source', 'different image'])('does not register an unverified image (%s)', async (reason) => {
    const { tx, ctx, generated, materials } = fixture()
    ctx.asset.materialId = null
    ctx.asset.toolboxAssetId = 'tool'
    if (reason === 'external') generated.resultUrl = 'https://example.invalid/image.png'
    if (reason === 'wrong source') generated.params.workflowAssetId = 'other'
    ctx.asset.imageUrl = reason === 'different image' ? 'different.png' : generated.resultUrl
    await expect(resolveVoiceLibraryPlan(tx, ctx)).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
    expect(materials.create).not.toHaveBeenCalled()
  })
  it.each(['main', 'look'])('syncs a project clip to the actor’s personal %s without moving either source', async (id) => {
    const { tx, ctx, rows, materials } = fixture()
    ctx.session = { user: { id: 'ws', actorId: 'member', workspaceOwnerId: 'ws' } } as AuthSession
    ctx.asset.materialId = id
    ctx.asset.voiceMaterialId = 'old-project-clip'
    for (const row of rows.slice(0, 3)) Object.assign(row, { projectId: 'personal', personalOwnerId: 'member' })
    Reflect.deleteProperty(rows[0].metadata, 'voiceMaterialId')
    const { plan } = await resolveVoiceLibraryPlan(tx, ctx)
    expect(plan).toMatchObject({ personal: true, replace: false, inherited: id === 'look' })
    expect(materials.create).not.toHaveBeenCalled()
    const result = await syncWorkflowVoice(tx, ctx, plan)
    expect(result).toMatchObject({ voiceMaterialId: 'clip', materialId: id })
    expect(rows[3]).toMatchObject({ id: 'clip', projectId: 'p', personalOwnerId: null })
    expect(rows[4]).toMatchObject({ id: 'new', type: 'audio', userId: 'ws', projectId: 'personal', personalOwnerId: 'member', storageKey: 'clip.mp3' })
    expect(rows[0].metadata).toMatchObject({ voiceMaterialId: 'new' })
    expect(rows[1].metadata).toMatchObject({ voiceMaterialId: 'new' })
    expect(rows[2].metadata).toMatchObject({ voiceMaterialId: 'other' })
    const again = await resolveVoiceLibraryPlan(tx, ctx)
    expect(again.plan.replace).toBe(false)
    await syncWorkflowVoice(tx, ctx, again.plan)
    expect(materials.create).toHaveBeenCalledOnce()
  })
  it('requires replacement consent for a personal voice and rejects other owners', async () => {
    const { tx, ctx, rows, materials } = fixture()
    ctx.session = { user: { id: 'ws' } } as AuthSession
    Object.assign(rows[0], { projectId: 'personal', personalOwnerId: 'ws' })
    const { plan } = await resolveVoiceLibraryPlan(tx, ctx)
    expect(plan.replace).toBe(true)
    await expect(syncWorkflowVoice(tx, ctx, { ...plan, replace: false })).rejects.toMatchObject({ code: 'CONFLICT' })
    Object.assign(rows[0], { personalOwnerId: 'someone-else' })
    await expect(syncWorkflowVoice(tx, ctx, plan)).rejects.toThrow()
    expect(materials.create).not.toHaveBeenCalled()
    expect(materials.updateMany).not.toHaveBeenCalled()
    Object.assign(rows[0], { personalOwnerId: 'ws' })
    await syncWorkflowVoice(tx, ctx, plan)
    expect(rows[0].metadata).toMatchObject({ voiceMaterialId: 'new' })
  })
  it('rejects a personal look linked to a project main and a restricted actor', async () => {
    const { tx, ctx, rows, materials } = fixture()
    ctx.asset.materialId = 'look'
    Object.assign(rows[1], { projectId: 'personal', personalOwnerId: 'ws' })
    await expect(resolveVoiceLibraryPlan(tx, ctx)).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
    Object.assign(rows[0], { projectId: 'personal', personalOwnerId: 'ws' })
    ctx.session = { user: { id: 'ws', contentRestrictions: ['asset-library'] } } as AuthSession
    await expect(resolveVoiceLibraryPlan(tx, ctx)).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
    expect(materials.create).not.toHaveBeenCalled()
  })
  it('checks project access and detects a change after preview', async () => {
    const { tx, ctx, rows, materials } = fixture()
    const { plan } = await resolveVoiceLibraryPlan(tx, ctx)
    expect(requireMaterialProjectAccess).toHaveBeenCalledWith(tx, ctx.session, 'p')
    rows[0].updatedAt = new Date(11)
    await expect(syncWorkflowVoice(tx, ctx, plan)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(materials.updateMany).not.toHaveBeenCalled()
  })
})
