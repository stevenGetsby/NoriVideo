import { afterEach, expect, it, vi } from 'vitest'
import { referencePurposes, suggestReferences } from '@/lib/batch-workflow/reference-plan'
import { preparePackageSession, runPackageRequest } from '@/lib/batch-workflow/package-agent'
import { boardFindings } from '@/lib/batch-workflow/board-source'
import { spokenText, quotations } from '@/lib/skill-agent/shot-timeline.mjs'
import type { BatchItemDTO, StoryboardArtifact, WorkflowSkillDTO } from '@/lib/batch-workflow/types'

const main =
  '必读 `base.md`\n[Rain](refs/a.md) for rainfall scenes\n[声音](refs/b.md) 用于对白、口型\n[none](../x.md) for rainfall\n```\n[no](x.md) for rainfall\n```'
const files = {
  'SKILL.md': main,
  'base.md': 'BASE_ONLY',
  'refs/a.md': 'RAIN_ONLY',
  'refs/b.md': 'SOUND_ONLY',
  'x.md': 'OTHER',
}
const skill = {
  id: 'abc',
  version: 1,
  stage: 'storyboard',
  persistedPackage: true,
  skillPackage: { files },
} as unknown as WorkflowSkillDTO
const opts = { id: 'abc', version: 1, limit: 4, paths: [] as string[], instruction: '' }
function start(paths: string[] = []) {
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_ACTOR', 'test')
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_IDS', 'abc')
  return preparePackageSession(skill, 'storyboard', { ...opts, paths }, 'test')!
}
afterEach(() => vi.unstubAllEnvs())
it('only recommends linked local documents with matching purposes', () => {
  expect([...referencePurposes(main, files).keys()]).toEqual(['refs/a.md', 'refs/b.md'])
  expect(suggestReferences(main, files, [], 'rainfall')).toEqual([
    { path: 'refs/a.md', hits: ['rainfall'], chars: 9 },
  ])
  expect(suggestReferences(main, files, ['refs/a.md'], 'rainfall 角色对白')[0].path).toBe('refs/b.md')
  expect(suggestReferences('standalone', { 'SKILL.md': 'standalone' }, [], 'rainfall')).toEqual([])
})
it('does not imply a delivery or start a tool call from a recommendation', async () => {
  const s = start()
  expect(s.audit.preloaded).toEqual(['SKILL.md', 'base.md'])
  expect(s.prompt).toContain('rainfall scenes')
  expect(s.prompt).toContain('"purpose"')
  expect(s.prompt).not.toContain('RAIN_ONLY')
  expect(s.audit.guide?.responses).toEqual([])
  const call = vi.fn(async () => ({ text: '{"shots":[]}', modelKey: 'm', chargedCostCny: 1 }))
  await runPackageRequest(s, 'batch-workflow.storyboard', 'go', call)
  expect(call).toHaveBeenCalledTimes(1)
  expect(s.audit.guide?.responses).toEqual(['batch-workflow.storyboard'])
  expect(s.audit.guide?.deliveries).toEqual([])
  expect(start(['refs/a.md']).prompt).toContain('RAIN_ONLY')
})
it('preserves the original index for version one resumes', () => {
  const s = start()
  s.audit.contractVersion = 1
  s.audit.requests = 1
  s.audit.turns.push({ action: 'a', inputHash: 'old', modelKey: 'm', text: '{}' })
  const next = preparePackageSession(
    skill,
    'storyboard',
    { ...opts, paths: s.audit.preloaded, resume: true },
    'test',
    s.audit,
  )!
  expect(next.prompt).not.toContain('"purpose"')
  expect(next.audit.guide?.responses).toBeUndefined()
})
it('requires matching previous speech for tail echoes and preserves actual spoken numbers', () => {
  expect(spokenText('甲说“等等”。承接上段“等等”的尾音与气息，不重复起句。')).toBe('等等')
  expect(spokenText('甲说“等等”。乙说“等等”的尾音与气息，不重复起句。')).toBe('等等等等')
  expect(spokenText('承接上段“继续”的余音，不重复起句。')).toBe('继续')
  expect(quotations('数字“12”为天空投影。时间光标快速跳动，最后定格在“秋天”。甲说“12”。').map((q) => q.kind)).toEqual(
    ['display', 'display', 'speech'],
  )
})
it('warns about local headers without renumbering shots or reading embedded labels', () => {
  const item = { stageStates: {}, stageOutputs: {}, inputPayload: {} } as BatchItemDTO
  const shots = [
    { shotIndex: 4, sceneIndex: 4, durationSec: 2, videoPrompt: '【镜头1】门口' },
  ] as StoryboardArtifact['shots']
  expect(boardFindings(item, shots).join()).toContain('分段内编号')
  expect(shots[0].videoPrompt).toBe('【镜头1】门口')
  shots[0].videoPrompt = '甲说“【镜头1】”'
  expect(boardFindings(item, shots).join()).not.toContain('分段内编号')
})
