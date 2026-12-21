import { expect, it, vi } from 'vitest'
import { boardClips } from '@/lib/interactive/board-clips'
import { retryVideoProxy } from '@/lib/media/retry-video-proxy'
import { toPlayableVideoUrl } from '@/lib/media/image-url'
import { workflowErrorText } from '@/lib/batch-workflow/workflow-error-text'
import { canvasMaterialWhere } from '@/lib/frameos/canvas-material-scope'

const clip = { id: 'clip', type: 'video', position: { x: 1, y: 0 }, data: { videoUrl: 'images/a.mp4' } }
it('previews old video-only boards without changing nodes or guessing a story path', () => {
  const nodes = [clip, { ...clip, id: 'first', position: { x: 0, y: 0 }, data: { contentUrl: '/m/m_first' } }]
  const items = boardClips(nodes, 'p', 'chapter')
  expect(items.map(item => item.segment.id)).toEqual(['first', 'clip'])
  expect(toPlayableVideoUrl(items[1].media?.url)).toContain('playback=1')
  expect(nodes[0]).toBe(clip)
  expect(boardClips([...nodes, { ...clip, type: 'story_scene' }], 'p', 'chapter')).toEqual([])
  expect(boardClips([{ ...clip, data: {} }], 'p', 'chapter')).toEqual([])
})
it('retries the same object once and leaves other sources alone', () => {
  const video = { src: '/m/m_clip', getAttribute() { return this.src }, play: vi.fn(async () => {}), paused: false }
  const retry = () => retryVideoProxy(video as unknown as HTMLVideoElement)
  expect(retry()).toBe(true)
  expect(video.src).toBe('/m/m_clip?proxy=1')
  expect(retry()).toBe(false)
  expect(video.play).toHaveBeenCalledTimes(1)
  video.src = toPlayableVideoUrl('video/clip.mp4')!
  expect(retry()).toBe(true)
  expect(video.src).toBe('/api/storage/sign?key=video%2Fclip.mp4&playback=1&proxy=1')
  expect(retry()).toBe(false)
  video.src = '/api/storage/sign?key=video%2Fclip.mp4&poster=480'
  expect(retry()).toBe(false)
  video.src = 'https://example.org/m/m_clip'
  expect(retry()).toBe(false)
})
it('shows historical team names without upstream IDs, tokens or internal keys', () => {
  const error = '调用文本大模型失败（team::m_demo）：The model service is temporarily unavailable. Please try again later. (request id: example)。系统不会自动切换模型。'
  expect(workflowErrorText(error, { 'team::m_demo': '文本模型 A' })).toBe('调用文本大模型失败（文本模型 A）：模型服务暂时不可用，请稍后重试。系统不会自动切换模型。')
  expect(workflowErrorText(error + ' Bearer abcdef')).not.toMatch(/team::|example|abcdef/)
})
it('restricts mounted references to the same authorized projects or personal owner', () => {
  const scope = canvasMaterialWhere(['workspace'], 'me', ['a', 'b', 'global', 'personal', 'global-asset-hub'], 'board', 'all', ['old'])
  expect(scope.userId).toEqual({ in: ['workspace'] })
  expect(scope.OR).toEqual([{ projectId: 'personal', personalOwnerId: 'me' }, expect.objectContaining({
    projectId: { in: ['a', 'b'] }, personalOwnerId: null,
  })])
})
