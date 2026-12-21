import { describe, it, expect } from 'vitest'
import { shotTimeline, spokenText } from '@/lib/skill-agent/shot-timeline.mjs'
import { convert } from '@/lib/skill-agent/artifacts.mjs'
import { currentBoardWarnings } from '@/lib/batch-workflow/board-direction'
import type { BatchItemDTO, StoryboardArtifact } from '@/lib/batch-workflow/types'

const cuts = [
  { id: 'A', start: 61.5, end: 62.25 },
  { id: 'B', start: 62.25, end: 64, carry: true },
]
const text =
  '[00:00-00:03] 全组 [00:00-00:00.75] 她说：“今天可以出发了。” [00:00,75 --> 02.5] 移到路边 [00:02.5-00:03] 静默'
const scene = { sceneIndex: 1, dialogue: '甲：“今天可以出发了。”', cuts }
const shot: StoryboardArtifact['shots'][number] = {
  title: '出发',
  visualDescription: '移到路边',
  referencedAssetNames: [],
  inputMode: 'text',
  negativeConstraints: '',
  shotId: 's',
  shotIndex: 1,
  sceneIndex: 1,
  durationSec: 3,
  videoPrompt: text,
  referencedAssetIds: [],
  shotType: '组合景别（近景、全景）',
  cameraMovement: '多段运镜：跟拍、缓慢推进',
}
const check = (videoPrompt: string) =>
  convert('storyboard', { shots: [{ ...shot, videoPrompt }] }, { scenes: [scene], items: [] }).issues.join(' ')

describe('shared shot timeline', () => {
  it('reads decimal times, short ends, group headers, source offsets, carry and silent tail', () => {
    const snapshot = structuredClone(cuts)
    const view = shotTimeline(text, 3, cuts)
    expect(view.cuts).toHaveLength(3)
    expect(view.windows).toMatchObject([{ start: 0, end: 2.5, chars: 7, id: 'A' }])
    expect(view.issues).toEqual([])
    expect(cuts).toEqual(snapshot)
    expect(check(text)).toBe('')
  })
  it('does not invent a pause or claim that all silent cuts are carry', () => {
    expect(shotTimeline(text, 3).fast[0].rate).toBeCloseTo(7 / 0.75)
    expect(shotTimeline(text.replace('移到路边', '尾音延续'), 3).fast).toEqual([])
    expect(shotTimeline(text.replace('移到路边', '他说“下一句”'), 3, cuts).windows).toHaveLength(2)
  })
  it('keeps local evidence for a short window and detects missing or overlapping cuts', () => {
    const v = shotTimeline('[00:00-00:00.5] 她说「听得见吗」 [00:00.4-00:04] 停', 3, cuts)
    expect(v.missing).toEqual(['A', 'B'])
    expect(v.issues.join()).toContain('时间码越界')
    expect(v.issues.join()).toContain('8.0 字/秒')
    expect(shotTimeline('[00:00-00:02] 停 [00:01-00:03] 推', 3).issues.join()).toContain('重叠')
  })
  it('masks timecodes in spoken quotes without using them as a cut', () => {
    const v = shotTimeline('她说“从00:01-00:02开始”', 4)
    expect(v.cuts).toEqual([])
    expect(v.issues).toContain('对白内含时间码')
  })
  it('separates screen directions from explicit and repeated speech', () => {
    const t =
      '招牌写着“开门”。她做出“不要”的手势，听见“开门”。投影显示“12公里”。字幕：“后期”。他说“开门”，又喊「开门」。'
    expect(spokenText(t)).toBe('开门开门开门')
    const warnings = shotTimeline(t, 12).issues.join()
    expect(warnings).toContain('12公里')
    expect(warnings).toContain('叠字')
    expect(warnings).not.toContain('招牌')
    expect(spokenText('A: "Go!" B: 『走！』 A: "Go!"')).toBe('Go走Go')
  })
  it('detects dropped or edited quotes even if the original is now on a sign', () => {
    for (const changed of ['她说“今天不走。”', '标识“今天可以出发了。”', '无声'])
      expect(check(text.replace('她说：“今天可以出发了。”', changed))).toContain('对白与确认稿不一致')
  })
  it('does not compare a composite description only against the first cut, but keeps true conflicts', () => {
    const item = { stageStates: {}, stageOutputs: { script_rewrite: { scenes: [scene] } } } as unknown as BatchItemDTO
    const run = (prompt: string, type: string) =>
      currentBoardWarnings(item, [
        { ...shot, videoPrompt: prompt, shotType: type },
      ]).join()
    expect(run(text.replace('她说', '近景，跟拍，她说'), shot.shotType)).not.toContain('可能不一致')
    expect(run('近景，固定机位。她说“今天可以出发了。”', '全景')).toContain('可能不一致')
  })
  it('flags only referenced role profiles and respects explicit voice bindings', () => {
    const item = {
      stageStates: {},
      stageOutputs: {
        asset_extraction: {
          items: [
            { name: '甲', id: 'a', kind: 'character', description: '女性外形', voiceProfile: '青年男声' },
            { name: '乙', id: 'b', kind: 'character', voiceProfile: '低音' },
          ],
        },
      },
    } as unknown as BatchItemDTO
    const shots = [1, 2].map((n) => ({
      ...shot,
      shotIndex: n,
      referencedAssetIds: ['a'],
    })) as StoryboardArtifact['shots']
    const messages = () => currentBoardWarnings(item, shots).join()
    expect(messages()).toContain('有意配音')
    expect(messages()).toContain('直接绑定')
    expect(messages()).not.toContain('乙')
    item.stageOutputs.asset_extraction!.items[0].voiceMaterialId = 'voice'
    expect(messages()).not.toContain('直接绑定')
  })
})
