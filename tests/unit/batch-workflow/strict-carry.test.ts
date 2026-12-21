import { afterEach, expect, it, vi } from 'vitest'
import { verifyStrictShots } from '@/lib/batch-workflow/board-source'
import { repairCandidates } from '@/lib/batch-workflow/board-repair'
import { preparePackageSession, runPackageRequest } from '@/lib/batch-workflow/package-agent'
import type { BatchItemDTO } from '@/lib/batch-workflow/types'
import { workflowSkill } from './workflow-skill.fixture'

const cuts = [
  { id: 'a', start: 20, end: 21.5, action: '走', line: '甲：“风起了，回家吧。”' },
  { id: 'b', start: 21.5, end: 23, action: '停', carry: true },
  { id: 'c', start: 23, end: 24, action: '点头', line: '乙：“好。”' },
]
const prompt = '【00:00-00:01.5】甲说：“风起了，”【00:01.5-00:03】画外续声：“回家吧。”【00:03-00:04】乙说：“好。”'
const shot = { sceneIndex: 1, durationSec: 4, videoPrompt: prompt, shotId: 'one' }
const units = [{ unitIndex: 1, durationSec: 4, payload: { cuts } }]
const verify = (videoPrompt: string) => verifyStrictShots([{ ...shot, videoPrompt }], units)

it('allows exact split speech only in declared adjacent carry windows with local timecodes', () => {
  verify(prompt)
  verify(prompt.replace('风起了，', '风起了，回家吧。').replace('画外续声：“回家吧。”', '承接上镜'))
  const independent = cuts.map((c) => ({ ...c, carry: false }))
  expect(() => verifyStrictShots([shot], [{ ...units[0], payload: { cuts: independent } }])).toThrow('原声')
  expect(() => verifyStrictShots([{ ...shot, durationSec: 5 }], units)).toThrow('时长')
})

it.each([
  prompt.replace('回家吧', '回家'),
  prompt.replace('画外续声', '字幕'),
  prompt.replace('画外续声', '招牌'),
  prompt.replace('回家吧', '回家吧回家吧'),
  prompt.replace('00:01.5-00:03', '00:02-00:03'),
  prompt.replace('好。', '不。'),
  prompt.replace('风起了，', '回家吧。').replace('续声：“回家吧。', '续声：“风起了，'),
  prompt.replace('续声：“回家吧。”', '续声：').replace('乙说', '甲说：“回家吧。”乙说'),
])('rejects missing, substituted, duplicated or displaced speech %#', (text) => {
  expect(() => verify(text)).toThrow('原声')
})

afterEach(() => vi.unstubAllEnvs())
it('rechecks the original return under the exact request hash without a payable fallback', async () => {
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_ACTOR', 'tester')
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_IDS', 'custom')
  const skill = workflowSkill({
    id: 'custom',
    version: 1,
    stage: 'storyboard',
    skillPackage: { files: { 'SKILL.md': 'Shots' } },
    persistedPackage: true,
  })
  const opts = { id: 'custom', version: 1, limit: 1, instruction: '', paths: [] }
  const item = {
    stageOutputs: { script_analysis: { beats: [{ cuts }] } },
    stageStates: {},
  } as unknown as BatchItemDTO
  const action = 'batch-workflow.storyboard.chunk_1'
  const text = JSON.stringify({ shots: [shot] })
  const s = preparePackageSession(skill, 'storyboard', opts, 'tester')!
  await runPackageRequest(s, action, 'input', async () => ({ text, modelKey: 'test' }))
  const report = { ...s.audit, segmentPlanKey: 'p', contextKey: 'c', segmentCount: 1, segments: [] }
  expect(repairCandidates(report)).toBeUndefined()
  expect(repairCandidates(report, item)).toHaveLength(1)
  expect(
    repairCandidates({ ...report, turns: [{ ...report.turns[0], text: text.replace('回家吧', '回家') }] }, item),
  ).toBeUndefined()
  const invoke = vi.fn()
  const replay = (input: string) => {
    const session = preparePackageSession(
      skill,
      'storyboard',
      { ...opts, resume: true, assembleOnly: true },
      'tester',
      report,
      item,
    )!
    session.replay!.set(action, new Set())
    return runPackageRequest(session, action, input, invoke)
  }
  const result = await replay('input')
  expect(result.json.shots).toEqual([shot])
  expect(result.usage.calls).toBe(0)
  await expect(replay('changed')).rejects.toThrow()
  expect(invoke).not.toHaveBeenCalled()
  expect(report.turns[0].text).toBe(text)
})
