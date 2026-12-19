import { it, expect, vi } from 'vitest'
import { preparePackageSession, runPackageRequest } from '@/lib/batch-workflow/package-agent'
import { parseArtifact } from '@/lib/batch-workflow/skill-artifact'
import { repairCandidates } from '@/lib/batch-workflow/board-repair'
import type { WorkflowSkillDTO } from '@/lib/batch-workflow/types'
const text = '{"shots":[{"videoPrompt":"甲说\\"啊，哈\\""，"negativeConstraints":["无字幕","无水印"]}]}'
it('only repairs a single structural comma in complete storyboard data', () => {
  expect(parseArtifact(text).value.shots[0].videoPrompt).toBe('甲说"啊，哈"')
  for (const bad of [
    text.slice(0, -1),
    text.replace('","', '"，"'),
    text.replace('{', '{"tool":"x",'),
    text.replace('{', '{"shots":[],'),
  ])
    expect(() => parseArtifact(bad)).toThrow()
})
it('recovers original response before retry, replays only identical input and cannot spend on a cache miss', async () => {
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_ACTOR', 'tester')
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_IDS', 'custom')
  try {
    const skill = {
      id: 'custom',
      version: 1,
      stage: 'storyboard',
      skillPackage: { files: { 'SKILL.md': 'Make shots.' } },
      persistedPackage: true,
    } as unknown as WorkflowSkillDTO
    const opts = { id: 'custom', version: 1, limit: 16, instruction: '', paths: [] }
    const session = preparePackageSession(skill, 'storyboard', opts, 'tester')!
    const action = 'batch-workflow.storyboard.chunk_2'
    const result = await runPackageRequest(session, action, 'source', async () => ({ text, modelKey: 'm' }))
    expect(result.json.shots).toHaveLength(1)
    const prev = {
      ...session.audit,
      segmentPlanKey: 'p',
      segmentCount: 2,
      contextKey: 'c',
      segments: [{ index: 1, key: 'key', shots: [], pacingStyle: '' }],
    }
    expect(repairCandidates(prev)).toHaveLength(1)
    expect(repairCandidates({ ...prev, turns: [{ ...prev.turns[0], truncated: true }] })).toBeUndefined()
    const resume = () =>
      preparePackageSession(
        skill,
        'storyboard',
        { ...opts, limit: 1, resume: true, assembleOnly: true },
        'tester',
        prev,
      )!
    const replay = async (input: string) => {
      const s = resume()
      s.replay!.set(action, new Set())
      return runPackageRequest(s, action, input, invoke)
    }
    const invoke = vi.fn()
    expect((await replay('source')).usage.calls).toBe(0)
    await expect(replay('changed')).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllEnvs()
  }
})
