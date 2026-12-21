import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'
import { projectParticipantWhere } from '@/lib/collaboration/access'
import { buildMockRequest } from '../../../helpers/request'

const auth = vi.hoisted(() => vi.fn())
const references = vi.hoisted(() => vi.fn())
const db = vi.hoisted(() => {
  const tx = {
    opsAuditLog: { createMany: vi.fn() },
    $queryRaw: vi.fn(),
    project: { findFirst: vi.fn(), findMany: vi.fn(async () => [{ id: 'work', name: '作品甲' }]) },
    frameosToolboxAsset: { findMany: vi.fn() },
    batchItem: { findMany: vi.fn() },
    frameosMaterial: { findMany: vi.fn(), updateMany: vi.fn() },
  }
  return { ...tx, $transaction: vi.fn(async (callback: (value: typeof tx) => unknown) => callback(tx)) }
})
vi.mock('@/lib/api-auth', () => ({
  requireUserPermission: auth,
  isErrorResponse: (value: unknown) => value instanceof Response,
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/canvas/material-reference-guard', () => ({
  findCanvasMaterialsReferences: references,
  canvasMaterialReferenceConflictMessage: () => '素材仍被画布引用，无法删除。',
}))
vi.mock('@/lib/frameos/character-voice-service', () => ({
  findBoundCharacterVoices: vi.fn(async () => new Map()),
}))
import { POST } from '@/app/api/frameos/materials/bulk-delete/route'

const time = new Date('2026-10-14T00:00:00Z')
const material = (id: string, values = {}) => ({
  id, userId: 'manager-1', projectId: 'global', source: 'upload', metadata: { assetAuthor: 'asset-child' },
  updatedAt: time, deletedAt: null, resultUrl: 'asset.jpg', storageKey: 'asset.jpg', ...values,
})
const request = (body: unknown) => buildMockRequest({
  path: '/api/frameos/materials/bulk-delete', method: 'POST', body,
})
const context = { params: Promise.resolve({}) }

describe('material bulk trash permissions and atomicity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.mockResolvedValue({ session: { user: {
      id: 'manager-1', workspaceOwnerId: 'manager-1', actorId: 'asset-child', role: 'asset', permissions: ['bulkMaterialTrash'],
    } } })
    db.project.findFirst.mockResolvedValue({ id: 'project-1' })
    db.frameosMaterial.findMany.mockResolvedValue([material('a'), material('b')])
    db.frameosMaterial.updateMany.mockResolvedValue({ count: 1 })
    references.mockResolvedValue(new Map())
  })

  it('only permits assetWrite, deduplicates ids and soft-deletes in one transaction', async () => {
    const response = await POST(request({ materialIds: [' a ', 'b', 'a'] }), context)
    expect(response.status).toBe(200)
    expect(auth).toHaveBeenCalledWith(['assetWrite'])
    expect(db.$transaction).toHaveBeenCalledTimes(1)
    expect(db.frameosMaterial.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, userId: 'manager-1' },
    })
    expect(db.frameosMaterial.updateMany).toHaveBeenCalledTimes(2)
    expect(db.frameosMaterial.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', userId: 'manager-1', projectId: 'global', source: 'upload', updatedAt: time, deletedAt: null },
      data: { deletedAt: expect.any(Date), deletedById: 'asset-child', isFavorited: false },
    })
    expect(await response.json()).toMatchObject({ success: true, materialIds: ['a', 'b'], deletedCount: 2 })
  })

  it('trashes only inactive workflow versions and protects current, role and non-workflow outputs', async () => {
    const ids = ['old', 'live', 'role', 'canvas', 'pending', 'video', 'take', 'look', 'copy']
    db.frameosMaterial.findMany.mockResolvedValueOnce(ids.map(id => material(id, {
      source: 'toolbox', type: ['video', 'take'].includes(id) ? 'video' : 'image', status: id === 'pending' ? 'processing' : 'ready',
      storageKey: `key-${id}`, resultUrl: null, metadata: { assetAuthor: 'asset-child', ...(id === 'role' ? { voiceMaterialId: 'voice' } : {}) },
    }))).mockResolvedValueOnce([{ metadata: { lookOf: 'look' } }, { projectId: 'hidden', metadata: { inheritedFrom: { projectId: 'work', materialId: 'copy' } } }])
    db.frameosToolboxAsset.findMany.mockResolvedValueOnce(ids.map(id => ({ materialId: id, id: `task-${id}`, source: id === 'canvas' ? 'canvas' : 'batch_workflow' })))
    db.batchItem.findMany.mockResolvedValueOnce([{ batchRun: { projectId: 'work' }, stageOutputs: {
      asset_extraction: { items: [{ selectedVersionIndex: 1, versions: [{ materialId: 'old' }, { storageKey: 'key-live' }] }] },
      video_gen: { shots: [{ selectedTakeIndex: 0, takes: [{ assetId: 'task-take' }, { materialId: 'video' }] }] },
    } }])
    const response = await POST(request({ materialIds: ids }), context)
    const payload = await response.json()
    expect(payload.materialIds).toEqual(['old', 'video'])
    expect(payload.results[1].reason).toContain('作品甲」的S3')
    expect(payload.results[6].reason).toContain('S5')
    expect(payload.results[7].reason).toContain('造型')
    expect(payload.results[8].reason).toContain('其他作品')
    expect(db.frameosMaterial.updateMany).toHaveBeenCalledTimes(2)
  })

  it('requires separate bulk permission and retains other creators’ materials by default', async () => {
    auth.mockResolvedValueOnce({ session: { user: { id: 'manager-1', actorId: 'asset-child', role: 'asset' } } })
    expect((await POST(request({ materialIds: ['a'] }), context)).status).toBe(403)
    expect(db.frameosMaterial.updateMany).not.toHaveBeenCalled()
    db.frameosMaterial.findMany.mockResolvedValueOnce([material('a'), material('b', { metadata: { assetAuthor: 'other' } })])
    expect(await (await POST(request({ materialIds: ['a', 'b'] }), context)).json()).toMatchObject({ materialIds: ['a'], skippedCount: 1 })
    expect(db.opsAuditLog.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ targetId: 'a', operatorUserId: 'asset-child' })] })
  })

  it('trashes unused clips but skips workflow voices, other generated audio and videos', async () => {
    const clip = { source: 'creative', type: 'audio', metadata: { originType: 'workflow-voice-clip', createdBy: 'asset-child' } }
    db.frameosMaterial.findMany.mockResolvedValueOnce([material('a', clip), material('b', clip),
      material('c', { ...clip, type: 'video' }), material('d', { ...clip, metadata: {} })])
    db.$queryRaw.mockResolvedValueOnce([{ id: 'b', bound: BigInt(1) }])
    const response = await POST(request({ materialIds: ['a', 'b', 'c', 'd'] }), context)
    expect(await response.json()).toMatchObject({ materialIds: ['a'], skippedCount: 3, results: [
      { deleted: true }, { deleted: false, reason: expect.stringContaining('S3') }, { deleted: false }, { deleted: false },
    ] })
    expect(db.frameosMaterial.updateMany).toHaveBeenCalledOnce()
  })
  it('does not touch data when account permissions deny the operation', async () => {
    auth.mockResolvedValueOnce(NextResponse.json({ message: 'forbidden' }, { status: 403 }))
    expect((await POST(request({ materialIds: ['a'] }), context)).status).toBe(403)
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it.each([null, [], 'bad', {}, { materialIds: [] }, { materialIds: [1] },
    { materialIds: [''] }, { materialIds: ['a'.repeat(192)] },
    { materialIds: Array.from({ length: 201 }, (_, i) => String(i)) },
  ])('rejects malformed input before reading materials: %j', async (body) => {
    expect((await POST(request(body), context)).status).toBe(400)
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('rejects a batch containing an unknown or other-workspace id without partial changes', async () => {
    db.frameosMaterial.findMany.mockResolvedValueOnce([material('a')])
    expect((await POST(request({ materialIds: ['a', 'foreign'] }), context)).status).toBe(404)
    expect(db.frameosMaterial.updateMany).not.toHaveBeenCalled()
  })

  it('skips an inaccessible project without deleting the otherwise valid upload', async () => {
    db.frameosMaterial.findMany.mockResolvedValueOnce([material('a', { projectId: 'project-1' }), material('b')])
    db.project.findFirst.mockResolvedValueOnce(null)
    const response = await POST(request({ materialIds: ['a', 'b'] }), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ materialIds: ['b'], deletedCount: 1, skippedCount: 1 })
    expect(db.frameosMaterial.updateMany).toHaveBeenCalledTimes(1)
  })

  it('keeps generated assets while deleting eligible uploads in the same batch', async () => {
    db.frameosMaterial.findMany.mockResolvedValueOnce([material('a'), material('b', { source: 'creative' })])
    const response = await POST(request({ materialIds: ['a', 'b'] }), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ materialIds: ['a'], skippedCount: 1, results: [{ materialId: 'a', deleted: true }, { materialId: 'b', deleted: false, reason: '仅支持移除上传、继承、截取音频和已结束生成的工作流图片或视频。' }] })
    expect(db.frameosMaterial.updateMany).toHaveBeenCalledTimes(1)
  })

  it('deletes unreferenced items and retains referenced items with their reasons', async () => {
    references.mockResolvedValueOnce(new Map([['b', { referenced: true, counts: { currentCanvases: 1 } }]]))
    const response = await POST(request({ materialIds: ['a', 'b'] }), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ materialIds: ['a'], deletedCount: 1, skippedCount: 1, results: [{ materialId: 'a', deleted: true }, { materialId: 'b', deleted: false, reason: '素材仍被画布引用，无法删除。' }] })
    expect(db.frameosMaterial.updateMany).toHaveBeenCalledTimes(1)
  })

  it('allows idempotent retry without overwriting a previous deletedById', async () => {
    db.frameosMaterial.findMany.mockResolvedValueOnce([material('a', { deletedAt: time })])
    const response = await POST(request({ materialIds: ['a'] }), context)
    expect(response.status).toBe(200)
    expect(db.frameosMaterial.updateMany).not.toHaveBeenCalled()
    expect(await response.json()).toMatchObject({ deletedCount: 1, materialIds: ['a'] })
  })

  it('rejects concurrent changes using each exact observed updatedAt', async () => {
    db.frameosMaterial.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    const response = await POST(request({ materialIds: ['a', 'b'] }), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ materialIds: ['a'], skippedCount: 1, results: [{ materialId: 'a', deleted: true }, { materialId: 'b', deleted: false, reason: '素材已发生变化，请刷新后重试。' }] })
    expect(db.frameosMaterial.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({ id: 'b', updatedAt: time }),
    }))
  })

  it('does not reveal another member personal material through batch results', async () => {
    db.frameosMaterial.findMany.mockResolvedValueOnce([material('a'), material('b', { projectId: 'personal', personalOwnerId: 'member-2' })])
    expect((await POST(request({ materialIds: ['a', 'b'] }), context)).status).toBe(404)
    expect(db.frameosMaterial.updateMany).not.toHaveBeenCalled()
  })
})
