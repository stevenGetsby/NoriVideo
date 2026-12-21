import { workflowSkill } from './workflow-skill.fixture'
import { it, expect, vi, afterEach } from 'vitest'
import { currentVideoCounts, takeMatch, shotVersion } from '@/lib/batch-workflow/video-version'
import { collectReadyWorkflowExportClips } from '@/lib/batch-workflow/jianying-export'
import { executionChoices } from '@/components/batch-workflow/ExecutionBar'
import { serverMaterials } from '@/lib/batch-workflow/server-materials'
import { processMediaResult } from '@/lib/media-process'
import {
  pickCreateWorkflowDefaultVideoModelKey,
  type BatchItemDTO,
  type StoryboardShotItem,
  type VideoShotTake,
  type WorkflowAssetItem,
} from '@/lib/batch-workflow/types'
vi.mock('@/lib/storage', () => ({
  generateUniqueKey: () => 'one',
  uploadObject: vi.fn(async () => 'one'),
  toFetchableUrl: (s: string) => s,
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const shot = {
  shotId: 'a',
  shotIndex: 1,
  videoPrompt: '@窗 外面下雨',
  durationSec: 5,
  referencedAssetIds: ['window'],
} as StoryboardShotItem
const assets = [{ id: 'window', materialId: 'original' }] as WorkflowAssetItem[]
const take = {
  takeIndex: 1,
  durationSec: 5,
  status: 'ready',
  videoUrl: 'v.mp4',
  prompt: '图1（窗） 外面下雨；画面风格：写实',
} as VideoShotTake
it('verifies legacy prompt substitutions and rejects changed scenes and time', () => {
  expect(takeMatch(take, shot)).toBe('current')
  expect(takeMatch(take, { ...shot, videoPrompt: '@窗 外面' })).toBe('unverified')
  expect(takeMatch({ ...take, durationSec: 6 }, shot)).toBe('historical')
})
it('ties acceptance to the exact storyboard and media without modifying old takes', () => {
  const saved = { ...take, sourceVersion: shotVersion(shot, assets) }
  expect(takeMatch(saved, shot, assets)).toBe('current')
  expect(takeMatch(saved, shot, [{ ...assets[0], voiceMaterialId: 'voice' }])).toBe('historical')
  const next = { ...shot, dialogue: 'hello' }
  const item = {
    stageOutputs: {
      storyboard: { shots: [next] },
      asset_extraction: { items: assets },
      video_gen: { shots: [{ shotId: 'a', selectedTakeIndex: 0, takes: [saved] }] },
    },
  } as unknown as BatchItemDTO
  expect(currentVideoCounts(item.stageOutputs)?.readyCount).toBe(0)
  expect(collectReadyWorkflowExportClips(item)).toHaveLength(0)
  saved.acceptedVersion = shotVersion(next, assets)
  expect(currentVideoCounts(item.stageOutputs)?.readyCount).toBe(1)
  expect(collectReadyWorkflowExportClips(item)).toHaveLength(1)
  expect(takeMatch(saved, { ...next, dialogue: 'again' }, assets)).toBe('historical')
  expect(saved.prompt).toBe(take.prompt)
})
it('prefers available special model and keeps team identifier', () => {
  const wan = { modelKey: 'nori::wan3.0' },
    special = { modelKey: 'team::a', name: 'HappyWan 特价版' }
  expect(pickCreateWorkflowDefaultVideoModelKey([wan, special])).toBe('team::a')
  expect(pickCreateWorkflowDefaultVideoModelKey([wan, { ...special, configured: false }])).toBe(wan.modelKey)
  expect(
    pickCreateWorkflowDefaultVideoModelKey([
      wan,
      { ...special, name: '视频', runtimeModelKey: 'bopbop::happywan-nv' },
    ]),
  ).toBe('team::a')
})
it.each(['script_rewrite', 'storyboard', 'asset_extraction'] as const)(
  'uses declared defaults and opt-out for %s',
  (stage) => {
    const skill = workflowSkill({
      stage,
      id: 's',
      version: 2,
      persistedPackage: true,
      packageOrigin: 'stored',
      skillPackage: { files: { 'SKILL.md': 'G1 to G4' } },
    })
    const item = { stageOutputs: { script_analysis: { beats: [{}] } } } as BatchItemDTO
    const value = executionChoices(skill, item)
    expect(value).toMatchObject({
      smart: true,
      stagedReview: stage === 'script_rewrite',
      planBoard: stage === 'storyboard',
    })
    const plan = serverMaterials(skill, stage, 'skill_package', true, item, {
      id: 's',
      version: 2,
      instruction: '',
      ...value,
    })
    expect(!!plan.stagedReview).toBe(value.stagedReview)
    expect(!!plan.planBoard).toBe(value.planBoard)
    expect(!!plan.parallelScenes).toBe(stage === 'storyboard')
    expect(executionChoices(skill, item, {parallelScenes:false}).parallelScenes).toBeFalsy()
    expect(executionChoices(skill, item, {planBoard:false}).parallelScenes).toBeFalsy()
    expect(executionChoices(skill, item, { smart: false, stagedReview: false, planBoard: false })).toMatchObject({
      smart: false,
      stagedReview: false,
      planBoard: false,
    })
  },
)
it.each([[404, 4], [403, 1]])('bounds image downloads after HTTP %i', async (status, count) => {
  vi.useFakeTimers()
  const fetch = vi.fn(async () => new Response(null, {status}))
  vi.stubGlobal('fetch', fetch)
  const result = expect(processMediaResult({source:'https://example.test/image', type:'image', keyPrefix:'image', targetId:'1'})).rejects.toThrow()
  await vi.runAllTimersAsync()
  await result
  expect(fetch).toHaveBeenCalledTimes(count)
})
it('retries a missing image using only the same URL and uploads once', async () => {
  vi.useFakeTimers()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response('ok'))
  vi.stubGlobal('fetch', fetch)
  const pending = processMediaResult({
    source: 'https://example.test/asset',
    type: 'image',
    keyPrefix: 'image',
    targetId: '1',
  })
  await vi.runAllTimersAsync()
  expect(await pending).toBe('one')
  expect(fetch.mock.calls.map((args) => args[0])).toEqual([
    'https://example.test/asset',
    'https://example.test/asset',
  ])
})
