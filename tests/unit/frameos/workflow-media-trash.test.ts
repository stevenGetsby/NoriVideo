import { describe, expect, it, vi } from 'vitest'
import { canTrashMaterial } from '@/lib/frameos/material-inherit'
import { unusedMaterialIds, visitCurrentWorkflow } from '@/lib/frameos/workflow-media-trash'

describe('workflow cleanup', () => {
  it('keeps effective fallbacks and references outside version lists', () => {
    const used = new Set<string>()
    visitCurrentWorkflow({ referenceMaterialIds: ['input'] }, {
      storyboard: { references: ['old-ref'] },
      asset_extraction: { items: [{ selectedVersionIndex: -1, versions: [
        { materialId: 'unused-image', status: 'ready' }, { materialId: 'effective', status: 'reused' },
      ] }] },
      video_gen: { exports: [{ materialId: 'export' }], shots: [{ takes: [
        { materialId: 'unused-video', status: 'ready' }, { materialId: 'playing', status: 'ready' }, { status: 'failed' },
      ] }] },
    }, token => used.add(token))
    for (const id of ['input', 'old-ref', 'effective', 'playing', 'export']) expect(used.has(id)).toBe(true)
    for (const id of ['unused-image', 'unused-video']) expect(used.has(id)).toBe(false)
  })

  it.each(['image', 'video'])('limits generated %s to terminal workflow results', type => {
    const item = { type, source: 'toolbox', businessSource: 'batch_workflow', status: 'ready' }
    expect(canTrashMaterial(item)).toBe(true)
    expect(canTrashMaterial({ ...item, status: 'processing' })).toBe(false)
    expect(canTrashMaterial({ ...item, businessSource: 'canvas' })).toBe(false)
    expect(canTrashMaterial({ ...item, type: 'audio' })).toBe(false)
  })

  it('excludes live references, roles, covers, canvas nodes and templates from the unused filter', async () => {
    const rows = ['free', 'role', 'cover', 'canvas', 'template', 'active', 'unrelated'].map(id => ({
      id, source: 'toolbox', type: 'image', status: 'ready', storageKey: `key-${id}`, metadata: id === 'role' ? { characterId: 'c' } : {},
    }))
    const tx = {
      frameosMaterial: { findMany: vi.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce([]) },
      frameosToolboxAsset: { findMany: async () => rows.slice(0, -1).map(r => ({ materialId: r.id, id: `task-${r.id}`, source: 'batch_workflow' })) },
      project: { findMany: async () => [{ id: 'p', name: 'P', coverImageKey: 'key-cover' }] },
      canvas: { findMany: async () => [{ id: 'c', nodes: [{ data: { materialId: 'canvas' } }] }] },
      canvasWorkflowTemplate: { findMany: async () => [{ id: 't', nodes: [{ storageKey: 'key-template' }], edges: [], studioDocuments: [] }] },
      batchItem: { findMany: async () => [{ batchRun: { projectId: 'p' }, inputPayload: { source: 'active' } }] },
    }
    expect(await unusedMaterialIds(tx as never, { user: { id: 'owner' } } as never, 'owner', { type: 'image' })).toEqual(['free'])
  })
})
