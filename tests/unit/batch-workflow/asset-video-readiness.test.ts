import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ items: [] as any[], assets: [] as any[], tasks: [] as any[], materials: [] as any[] }))
const prismaMock = vi.hoisted(() => ({
  batchRun: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  batchItem: { findFirst: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  frameosToolboxAsset: { findMany: vi.fn(), updateMany: vi.fn() },
  task: { findMany: vi.fn(), findUnique: vi.fn() },
  user: { findMany: vi.fn() },
  $transaction: vi.fn(),
  frameosMaterial: { findFirst: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/platform-services/config', () => ({ getPlatformServiceConfigResponse: () => ({ models: [], defaults: {} }) }))
vi.mock('@/lib/platform-services/model-selection', () => ({
  resolveModelKeyForViewer: (_c: unknown, key: string) => ({ allowed: true, modelKey: key, runtimeModelKey: key }),
  listSelectableModelsForViewer: () => [],
}))
vi.mock('@/lib/api-config', () => ({ resolveModelSelection: vi.fn(async (_u: string, key: string) => ({ modelKey: key })) }))
import { bindBatchItemAssetMaterial, selectShotTake, syncBatchItemTaskStatuses } from '@/lib/batch-workflow/executor'
vi.mock('@/lib/frameos/material-access', () => ({ ACCOUNT_MATERIAL_PROJECT_IDS: new Set(), requireMaterialProjectAccess: vi.fn() }))
import { resolveVoiceLibraryPlan } from '@/lib/batch-workflow/voice-library'
import type { AuthSession } from '@/lib/api-auth'
import type { Prisma } from '@prisma/client'
import { characterVoiceMaterialId } from '@/lib/frameos/character-voice-reference'
import { shotVersion } from '@/lib/batch-workflow/video-version'
import { collectReadyWorkflowExportClips } from '@/lib/batch-workflow/jianying-export'
import { WORKFLOW_STAGES } from '@/lib/batch-workflow/types'

const now = new Date().toISOString()
function take(status: string, videoUrl: string | null = 'video.mp4') {
  return { takeIndex: 0, taskId: 'task-1', assetId: 'toolbox-1', videoUrl, prompt: 'p', modelKey: 'm', inputMode: 'text', aspectRatio: '9:16', resolution: '720p', durationSec: 5, generateAudio: false, status, submittedAt: now }
}
function version(status: string, imageUrl: string | null = 'image.png') {
  return { versionIndex: 1, toolboxAssetId: 'toolbox-1', taskId: 'task-1', imageUrl, storageKey: imageUrl, materialId: 'mat-1', prompt: 'p', aspectRatio: '3:4', source: 'generated', status, createdAt: now }
}
function setup(output: Record<string, unknown>) {
  db.items = [{ id: 'item-1', batchRunId: 'run-1', revision: 2, executionKey: null, index: 0, title: 'I', inputPayload: {}, currentStage: 'video_gen', status: 'waiting_review', stageStates: Object.fromEntries(WORKFLOW_STAGES.map((s) => [s, { status: 'pending', skillSlug: '' }])), stageOutputs: output, errorMessage: null, createdAt: new Date(now), updatedAt: new Date(now) }]
}
function run() {
  return { id: 'run-1', userId: 'ws', createdById: 'ws', workId: null, projectId: 'p', templateId: 't', templateSnapshot: { id: 't', stages: WORKFLOW_STAGES.map((stage) => ({ stage, gateMode: 'manual_review', enabled: true })) }, title: 'R', track: 'commerce', runMode: 'gated', status: 'running', totalItems: 1, completedItems: 0, failedItems: 0, createdAt: new Date(now), updatedAt: new Date(now), items: db.items }
}
beforeEach(() => {
  vi.clearAllMocks()
  prismaMock.batchRun.findFirst.mockImplementation(async () => run())
  prismaMock.batchRun.findUnique.mockImplementation(async () => run())
  prismaMock.batchRun.update.mockImplementation(async ({ data }: any) => run())
  prismaMock.batchItem.findUnique.mockImplementation(async () => db.items[0])
  prismaMock.batchItem.findFirst.mockImplementation(async () => db.items[0])
  prismaMock.batchItem.updateMany.mockImplementation(async ({ where, data }: any) => {
    if (db.items[0].revision !== where.revision) return { count: 0 }
    const { revision, ...patch } = data
    Object.assign(db.items[0], patch, { revision: db.items[0].revision + 1 })
    return { count: 1 }
  })
  prismaMock.frameosToolboxAsset.findMany.mockImplementation(async () => db.assets)
  prismaMock.task.findMany.mockImplementation(async () => db.tasks)
  prismaMock.user.findMany.mockResolvedValue([])
  prismaMock.frameosMaterial.findFirst.mockImplementation(async ({ where }: any) => db.materials.find((m) => m.id === where.id && m.userId === 'ws') || null)
})

describe('bulk historical take review', () => {
  function fixture() {
    const shots = ['a', 'b', 'c'].map((shotId, i) => ({ shotId, shotIndex: i + 1, videoPrompt: 'new', durationSec: 4, referencedAssetIds: ['actor'] }))
    setup({ storyboard: { shots }, video_gen: { shots: shots.map(s => ({ ...s, selectedTakeIndex: 0,
      takes: [{ ...take('ready', s.shotId + '.mp4'), sourceVersion: 'old', takeIndex: 1 }, { ...take('ready'), takeIndex: 2 }],
    })) } })
    const board = db.items[0].stageOutputs.storyboard.shots
    return { workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', expectedRevision: 2,
      selections: [0, 2].map(i => ({ shotId: shots[i].shotId, takeIndex: 0, acceptVersion: shotVersion(board[i]) })) }
  }
  it('saves once, preserves other versions, enables export only for reviewed shots and rejects replay', async () => {
    const input = fixture()
    const { item } = await selectShotTake(input)
    expect(item.stageOutputs.video_gen?.readyCount).toBe(2)
    expect(collectReadyWorkflowExportClips(item).map(c => c.shotId)).toEqual(['a', 'c'])
    expect(item.stageOutputs.video_gen?.shots.map(s => s.takes[1].acceptedVersion)).toEqual([undefined, undefined, undefined])
    await expect(selectShotTake(input)).rejects.toMatchObject({ code: 'STALE_REVISION' })
    expect(prismaMock.batchItem.updateMany).toHaveBeenCalledTimes(1)
  })
  it.each(['missing', 'duplicate', 'version', 'take', 'active', 'current', 'revision', 'asset', 'empty'])('rejects the entire batch for %s', async reason => {
    const input = fixture()
    const outputs = db.items[0].stageOutputs
    const last = input.selections[1]
    if (reason === 'missing') last.shotId = 'unknown'
    if (reason === 'duplicate') last.shotId = 'a'
    if (reason === 'version') last.acceptVersion = 'stale'
    if (reason === 'take') last.takeIndex = 1
    if (reason === 'active') outputs.video_gen.shots[2].takes[1].status = 'processing'
    if (reason === 'current') outputs.video_gen.shots[2].takes[0].sourceVersion = last.acceptVersion
    if (reason === 'revision') input.expectedRevision--
    if (reason === 'asset') outputs.asset_extraction = { items: [{ id: 'actor', voiceMaterialId: 'new-voice' }] }
    if (reason === 'empty') input.selections = []
    await expect(selectShotTake(input)).rejects.toMatchObject({ code: ['duplicate', 'empty'].includes(reason) ? 'INVALID_PARAMS' : 'STALE_REVISION' })
    expect(prismaMock.batchItem.updateMany).not.toHaveBeenCalled()
    expect(outputs.video_gen.shots[0].takes[0].acceptedVersion).toBeUndefined()
  })
})

describe('asset and take readiness', () => {
  it.each(['queued', 'processing', 'failed', 'pending'])('rejects %s takes without changing selection', async (status) => {
    setup({ video_gen: { shots: [{ shotId: 's1', takes: [take(status)], selectedTakeIndex: -1 }] } })
    await expect(selectShotTake({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', shotId: 's1', takeIndex: 0 })).rejects.toMatchObject({ code: 'ASSET_NOT_READY', status: 409 })
    expect(db.items[0].stageOutputs.video_gen.shots[0].selectedTakeIndex).toBe(-1)
    expect(prismaMock.batchItem.updateMany).not.toHaveBeenCalled()
  })
  it('rejects a ready take with an empty URL and accepts a ready URL', async () => {
    setup({ video_gen: { shots: [{ shotId: 's1', takes: [take('ready', '')], selectedTakeIndex: -1 }] } })
    await expect(selectShotTake({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', shotId: 's1', takeIndex: 0 })).rejects.toMatchObject({ code: 'ASSET_NOT_READY' })
    db.items[0].stageOutputs.video_gen.shots[0].takes[0].videoUrl = 'ok.mp4'
    const result = await selectShotTake({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', shotId: 's1', takeIndex: 0 })
    expect(result.item.stageOutputs.video_gen?.shots[0].selectedTakeIndex).toBe(0)
  })
  it.each(['queued', 'processing', 'failed', 'pending'])('rejects adopting %s image versions', async (status) => {
    setup({ asset_extraction: { items: [{ id: 'a', kind: 'character', name: 'A', versions: [version(status)], selectedVersionIndex: -1 }] } })
    await expect(bindBatchItemAssetMaterial({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a', selectVersionIndex: 0 })).rejects.toMatchObject({ code: 'ASSET_NOT_READY' })
    expect(prismaMock.batchItem.updateMany).not.toHaveBeenCalled()
  })
  it.each(['ready', 'reused'])('adopts %s image versions', async (status) => {
    setup({ asset_extraction: { items: [{ id: 'a', kind: 'character', name: 'A', versions: [version(status)], selectedVersionIndex: -1 }] } })
    const result = await bindBatchItemAssetMaterial({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a', selectVersionIndex: 0 })
    expect(result.item.stageOutputs.asset_extraction?.items[0]).toMatchObject({ selectedVersionIndex: 0, imageUrl: 'image.png', status })
  })
  it.each([null, 'previous'])('retains the workflow voice across version changes and leaves library voice %s intact', async (previous) => {
    const image = { id: 'mat-1', type: 'image', userId: 'ws', metadata: { assetCategory: 'character', voiceMaterialId: previous } }
    db.materials = [image, { id: 'clip', type: 'audio', status: 'ready', userId: 'ws', resultUrl: 'clip.mp3' }]
    prismaMock.user.findMany.mockResolvedValue([{ id: 'ws' }])
    setup({ asset_extraction: { items: [{ id: 'a', kind: 'character', name: 'A', materialId: image.id,
      voiceMaterialId: previous, versions: [version('ready'), { ...version('ready'), materialId: 'mat-2', versionIndex: 2 }], selectedVersionIndex: 0 }] } })
    const params = { workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a' }
    await bindBatchItemAssetMaterial({ ...params, voiceMaterialId: 'clip', expectedRevision: 2 })
    expect(db.items[0].stageOutputs.asset_extraction.items[0]).toMatchObject({ voiceMaterialId: 'clip', voiceMaterialUrl: 'clip.mp3' })
    expect(characterVoiceMaterialId(db.materials[0].metadata)).toBe(previous)
    const next = await bindBatchItemAssetMaterial({ ...params, selectVersionIndex: 1, expectedRevision: 3 })
    expect(next.item.stageOutputs.asset_extraction?.items[0]).toMatchObject({ materialId: 'mat-2', voiceMaterialId: 'clip' })
  })
  it.each([true, false])('uses one transaction for library and workflow writes, revision conflict %s', async (conflict) => {
    const asset = { id: 'a', kind: 'character', name: 'A', materialId: 'mat-1', versions: [version('ready')], selectedVersionIndex: 0 }
    setup({ asset_extraction: { items: [asset] } })
    db.materials = [
      { id: 'mat-1', userId: 'ws', storageKey: 'image.png', updatedAt: new Date(now), metadata: { assetCategory: 'character' } },
      { id: 'clip', userId: 'ws', storageKey: 'voice.mp3', updatedAt: new Date(now), metadata: { originType: 'workflow-voice-clip', sourceRunId: 'run-1', sourceItemId: 'item-1' } },
    ]
    const session = { user: { id: 'ws', actorId: 'ws', role: 'admin' } } as AuthSession
    const staged = structuredClone(db.materials)
    const audit = vi.fn()
    const tx = { opsAuditLog: { create: audit }, frameosMaterial: { findFirst: prismaMock.frameosMaterial.findFirst, findMany: async () => [],
      updateMany: async ({ where, data }: any) => { Object.assign(staged.find((m) => m.id === where.id), data); return { count: 1 } } },
      batchItem: { findFirst: prismaMock.batchItem.findFirst, updateMany: conflict ? async () => ({ count: 0 }) : prismaMock.batchItem.updateMany },
    } as unknown as Prisma.TransactionClient
    prismaMock.$transaction.mockImplementationOnce(async (fn) => { const result = await fn(tx); db.materials = staged; return result })
    const { plan } = await resolveVoiceLibraryPlan(tx, { session, userId: 'ws', projectId: 'p', runId: 'run-1', itemId: 'item-1',
      revision: 2, voiceId: 'clip', asset: db.items[0].stageOutputs.asset_extraction.items[0] })
    const result = bindBatchItemAssetMaterial({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a',
      expectedRevision: 2, voiceMaterialId: 'clip', librarySync: { session, consent: plan } })
    if (conflict) await expect(result).rejects.toMatchObject({ code: 'STALE_REVISION' })
    else await result
    expect(prismaMock.$transaction).toHaveBeenCalledOnce()
    expect(audit).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'material.workflowVoice', targetId: 'mat-1', operatorUserId: 'ws' }) })
    expect(characterVoiceMaterialId(staged[0].metadata)).toBe('clip')
    expect(characterVoiceMaterialId(db.materials[0].metadata)).toBe(conflict ? null : 'clip')
    expect(db.items[0].stageOutputs.asset_extraction.items[0].voiceMaterialId).toBe(conflict ? undefined : 'clip')
  })
  it('rejects local-only binding when a clip has just been moved to trash', async () => {
    setup({ asset_extraction: { items: [{ id: 'a', kind: 'character', name: 'A', versions: [], selectedVersionIndex: -1 }] } })
    db.materials = [{ id: 'clip', type: 'audio', source: 'creative', metadata: { originType: 'workflow-voice-clip' }, userId: 'ws', updatedAt: new Date(now) }]
    const updateMany = vi.fn(async () => ({ count: 0 }))
    prismaMock.$transaction.mockImplementationOnce(async (fn) => fn({ frameosMaterial: { updateMany } }))
    await expect(bindBatchItemAssetMaterial({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a', voiceMaterialId: 'clip' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(updateMany).toHaveBeenCalledOnce()
    expect(prismaMock.batchItem.updateMany).not.toHaveBeenCalled()
  })
  it('loads the library voice when a fresh character uses a linked image', async () => {
    setup({ asset_extraction: { items: [{ id: 'a', kind: 'character', name: 'A', versions: [], selectedVersionIndex: -1 }] } })
    db.materials = [{ id: 'image', userId: 'ws', storageKey: 'image.png', metadata: { voiceMaterialId: 'clip' } }, { id: 'clip', userId: 'ws', storageKey: 'clip.mp3' }]
    const result = await bindBatchItemAssetMaterial({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a', materialId: 'image' })
    expect(result.item.stageOutputs.asset_extraction?.items[0]).toMatchObject({ voiceMaterialId: 'clip', voiceMaterialUrl: 'clip.mp3' })
  })
  it('rejects missing and cross-workspace materials without revealing them', async () => {
    setup({ asset_extraction: { items: [{ id: 'a', kind: 'character', name: 'A', versions: [], selectedVersionIndex: -1 }] } })
    db.materials = [{ id: 'other', userId: 'someone-else' }]
    await expect(bindBatchItemAssetMaterial({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a', materialId: 'missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(bindBatchItemAssetMaterial({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1', assetItemId: 'a', materialId: 'other' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
  it('keeps a previous ready URL when sync receives a failed empty result', async () => {
    setup({ asset_extraction: { items: [{ id: 'a', kind: 'character', name: 'A', versions: [version('ready')], selectedVersionIndex: 0, status: 'ready', imageUrl: 'old.png', storageKey: 'old.png', materialId: 'old-mat' }] }, video_gen: { shots: [{ shotId: 's1', takes: [take('ready', 'old.mp4')], selectedTakeIndex: 0 }] } })
    db.assets = [{ id: 'toolbox-1', status: 'failed', resultUrl: null, materialId: null, errorMessage: 'late failure', params: {}, updatedAt: new Date(now) }]
    db.tasks = [{ id: 'task-1', status: 'failed', errorMessage: 'late failure', finishedAt: new Date(now) }]
    await syncBatchItemTaskStatuses({ workspaceOwnerId: 'ws', batchRunId: 'run-1', itemId: 'item-1' })
    expect(db.items[0].stageOutputs.asset_extraction.items[0].imageUrl).toBe('image.png')
    expect(db.items[0].stageOutputs.video_gen.shots[0].takes[0].videoUrl).toBe('old.mp4')
  })
})
