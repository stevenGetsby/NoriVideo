import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ run: vi.fn(), read: vi.fn(), extract: vi.fn(), probe: vi.fn(), register: vi.fn(), upload: vi.fn(), remove: vi.fn() }))
vi.mock('@/lib/batch-workflow/service', () => ({ getBatchRunById: mocks.run }))
vi.mock('@/lib/media/video-audio', () => ({ extractVoiceAudioFromVideo: mocks.extract }))
vi.mock('@/lib/media/duration-probe', () => ({ probeMediaDurationSeconds: mocks.probe }))
vi.mock('@/lib/frameos/material-service', () => ({ registerFrameosMaterial: mocks.register }))
vi.mock('@/lib/storage', () => ({ extractStorageKey: (s: string) => s?.startsWith('video/') ? s : null,
  getObjectBuffer: mocks.read, generateUniqueKey: () => 'voice/clip.mp3', uploadObject: mocks.upload, deleteObject: mocks.remove }))
import { extractWorkflowVoiceClip, parseVoiceClipRequest } from '@/lib/batch-workflow/voice-clips'
const selection = { shotId: 'shot', takeIndex: 2, taskId: 'task', startSec: 1, endSec: 4, expectedRevision: 8 }
const input = { ...selection, workspaceOwnerId: 'owner', actorId: 'member', runId: 'run', itemId: 'item' }
function fixture() { return { id: 'run', projectId: 'project', items: [{ id: 'item', revision: 8, stageOutputs: {
  video_gen: { shots: [{ shotId: 'shot', shotIndex: 3, takes: [{ takeIndex: 2, taskId: 'task', status: 'ready', storageKey: 'video/take2.mp4', sourceVersion: 'original-v2' }] }] },
} }] } }
describe('workflow voice clip extraction', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.run.mockResolvedValue(fixture())
    mocks.read.mockResolvedValue(Buffer.from('video'))
    mocks.extract.mockResolvedValue(Buffer.from('audio'))
    mocks.probe.mockResolvedValueOnce(10).mockResolvedValueOnce(3.024)
    mocks.upload.mockResolvedValue('voice/clip.mp3')
    mocks.remove.mockResolvedValue(undefined)
    mocks.register.mockResolvedValue({ id: 'voice', title: 'clip', resultUrl: '/media/voice' })
  })
  it('extracts the persisted take and records immutable provenance without changing the workflow', async () => {
    expect(await extractWorkflowVoiceClip(input)).toMatchObject({ materialId: 'voice', durationSeconds: 3.024 })
    expect(mocks.run).toHaveBeenCalledWith({ workspaceOwnerId: 'owner', runId: 'run', includeItems: true })
    expect(mocks.read).toHaveBeenCalledWith('video/take2.mp4')
    expect(mocks.extract).toHaveBeenCalledWith(Buffer.from('video'), input)
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner', projectId: 'project', type: 'audio',
      metadata: expect.objectContaining({ sourceShotId: 'shot', sourceTakeIndex: 2, sourceTaskId: 'task', sourceVersion: 'original-v2', startSec: 1, endSec: 4 }) }))
  })
  it.each([{ expectedRevision: 7 }, { itemId: 'foreign' }, { shotId: 'other' }, { taskId: 'replaced' }, { takeIndex: 1 }])('rejects stale or foreign selection %j before reading media', async (patch) => {
    await expect(extractWorkflowVoiceClip({ ...input, ...patch })).rejects.toThrow()
    expect(mocks.read).not.toHaveBeenCalled()
    expect(mocks.upload).not.toHaveBeenCalled()
  })
  it('rejects unavailable and non-storage sources', async () => {
    const run = fixture()
    run.items[0].stageOutputs.video_gen.shots[0].takes[0].storageKey = 'https://untrusted.test/source.mp4'
    mocks.run.mockResolvedValue(run)
    await expect(extractWorkflowVoiceClip(input)).rejects.toThrow('站内存储')
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it('checks actual source and extracted durations and rejects videos without audio', async () => {
    await expect(extractWorkflowVoiceClip({ ...input, endSec: 12 })).rejects.toThrow('实际时长')
    expect(mocks.extract).not.toHaveBeenCalled()
    mocks.probe.mockReset().mockResolvedValue(10)
    mocks.extract.mockRejectedValueOnce(new Error('no audio'))
    await expect(extractWorkflowVoiceClip(input)).rejects.toThrow('音轨')
    mocks.probe.mockReset().mockResolvedValueOnce(10).mockResolvedValueOnce(1)
    await expect(extractWorkflowVoiceClip(input)).rejects.toThrow('长度不足')
    expect(mocks.upload).not.toHaveBeenCalled()
  })
  it('removes an uploaded object if material registration fails', async () => {
    mocks.register.mockRejectedValue(new Error('database unavailable'))
    await expect(extractWorkflowVoiceClip(input)).rejects.toThrow('database unavailable')
    expect(mocks.remove).toHaveBeenCalledWith('voice/clip.mp3')
  })
  it.each([null, {}, { ...selection, startSec: -1 }, { ...selection, endSec: 1.1 }, { ...selection, endSec: 32 },
    { ...selection, endSec: Infinity }, { ...selection, expectedRevision: '8' }, { ...selection, taskId: {} }])('rejects invalid request %j', (raw) => {
    expect(() => parseVoiceClipRequest(raw)).toThrow()
  })
  it('accepts half-second clips and strips any caller supplied URLs', () => {
    expect(parseVoiceClipRequest({ ...selection, endSec: 1.5, url: 'https://untrusted.test' })).toEqual({ ...selection, endSec: 1.5 })
  })
})
