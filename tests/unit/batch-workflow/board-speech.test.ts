import { expect, it } from 'vitest'
import { shotTimeline, spokenText } from '@/lib/skill-agent/shot-timeline.mjs'
import { matchesContinuousSpeech } from '@/lib/batch-workflow/board-source'
import { recoverShotSpeech, verifyPackageShots } from '@/lib/batch-workflow/board-speech'
import { repairPlan } from '@/lib/batch-workflow/board-repair'
import type { BatchItemDTO } from '@/lib/batch-workflow/types'
import type { PackageAudit } from '@/lib/batch-workflow/package-agent'

const cuts = [
  { id: 'x', start: 10, end: 11, action: '走', line: '甲：“风起了，回家吧。”' },
  { id: 'y', start: 11, end: 12, action: '停', carry: true },
  { id: 'z', start: 12, end: 13.5, action: '点头', line: '乙：“明天呢？”' },
]
const prompt =
  '[00:00-00:01]甲说：“风起了，”[00:01-00:02]画外续声：“回家吧。”[00:02-00:03.5]乙点头。\n[00:03.5-00:04]尾帧收束，无新增对白。'
const dialogue = '甲：“风起了，回家吧。”／乙：“明天呢？”'
const shot = { shotId: 's', sceneIndex: 1, durationSec: 4, videoPrompt: prompt, dialogue }
const units = [{ unitIndex: 1, durationSec: 4, payload: { cuts } }]
const result = prompt.replace('乙点头。', '乙点头。 乙：“明天呢？”')
const corrected = prompt.replace('乙点头。', '乙点头说“明天呢。”更正为“明天呢？”')

it('restores a line only from a matching attributed transcript and retains the silent tail', () => {
  const rows = [shot],
    events: string[] = []
  verifyPackageShots(rows, units, events)
  expect(rows[0].videoPrompt).toBe(result)
  expect(shot.videoPrompt).toBe(prompt)
  expect(events[0]).toContain('小镜 z')
  expect(recoverShotSpeech(rows[0], cuts)).toBeUndefined()
  expect(matchesContinuousSpeech(result, 4, cuts)).toBe(true)
  expect(matchesContinuousSpeech(result.replace('无新增对白', '甲说：“等等。”'), 4, cuts)).toBe(false)
  expect(matchesContinuousSpeech(result.replace('03.5-00:04', '03.6-00:04'), 4, cuts)).toBe(false)
})
it('retains only the exact final correction without changing any other words', () => {
  const patch = recoverShotSpeech({ ...shot, videoPrompt: corrected, dialogue: undefined }, cuts)
  expect(patch?.videoPrompt).toBe(corrected.replace('“明天呢。”更正为', ''))
  expect(recoverShotSpeech({ ...shot, videoPrompt: corrected.replace('明天呢。', '后天呢。') }, cuts)).toBeUndefined()
  expect(() =>
    verifyPackageShots([{ ...shot, videoPrompt: corrected.replace('明天呢。', '后天呢。') }], units, []),
  ).toThrow('人工确认')
  expect(recoverShotSpeech({ ...shot, videoPrompt: corrected.replace('更正为', '再说') }, cuts)).toBeUndefined()
})
it.each([
  { ...shot, dialogue: dialogue.replace('乙', '丙') },
  { ...shot, dialogue: '乙：“明天呢？”' },
  { ...shot, dialogue: dialogue.replace('明天', '后天') },
  { ...shot, videoPrompt: prompt.replace('乙点头', '乙沉默') },
  { ...shot, videoPrompt: prompt.replace('乙点头', '甲与乙点头') },
  { ...shot, videoPrompt: prompt.replace('乙点头', '乙说：“好啊”') },
  { ...shot, videoPrompt: prompt.replace('回家吧', '回家') },
  { ...shot, videoPrompt: prompt.replace('00:02-00:03.5', '00:02-00:03') },
])('does not write ambiguous or incomplete evidence %#', (row) =>
  expect(recoverShotSpeech(row, cuts)).toBeUndefined(),
)
it('previews original responses and refuses truncated or changed evidence', () => {
  const turn = {
    inputHash: 'h',
    action: 'batch-workflow.storyboard.chunk_1',
    text: JSON.stringify({ shots: [shot] }),
  }
  const f = { segmentPlanKey: 's', contextKey: 'c', segmentCount: 1, turns: [turn] } as PackageAudit
  const item = {
    stageOutputs: { script_analysis: { beats: [{ cuts }] } },
    stageStates: {},
  } as unknown as BatchItemDTO
  const plan = repairPlan(f, item)
  expect(plan?.notes.join()).toContain('独立对白')
  expect(plan?.candidates[0].text).toBe(turn.text)
  expect(repairPlan({ ...f, turns: [{ ...f.turns[0], truncated: true }] }, item)).toBeUndefined()
  expect(
    repairPlan({ ...f, turns: [{ ...f.turns[0], text: turn.text.replace('明天', '后天') }] }, item),
  ).toBeUndefined()
})
it('separates earlier voice echoes and visual references from new speech', () => {
  expect(spokenText('甲说：“走吧。”上一句“走吧”的尾音只作延续，不重复起句。')).toBe('走吧')
  expect(spokenText('甲说：“走吧。”乙说：“走吧。”')).toBe('走吧走吧')
  expect(spokenText('不出现“2000”等文字。手势落点与“回家”对应。“12”数字光牌。')).toBe('')
})
it('distinguishes combined windows and extended endings without certifying missing cuts', () => {
  const t = shotTimeline('[00:00-00:02]横移 [00:02-00:04]收尾', 4, cuts)
  expect(t.issues.join()).toContain('未单列内部切点')
  expect(t.issues.join()).toContain('末镜 z')
  expect(t.missing).toEqual(['x', 'y', 'z'])
})
