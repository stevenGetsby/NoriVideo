import { it, expect, vi, afterEach } from 'vitest'
import { preparePackageSession, runPackageRequest } from '@/lib/batch-workflow/package-agent'
import type { WorkflowSkillDTO } from '@/lib/batch-workflow/types'

function session(files: Record<string, string>) {
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_ACTOR', 'tester')
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_IDS', 'custom')
  const skill = {
    id: 'custom',
    version: 1,
    stage: 'storyboard',
    skillPackage: { files },
    persistedPackage: true,
  } as WorkflowSkillDTO
  const opts = { id: 'custom', version: 1, limit: 16, instruction: '', paths: [] }
  expect(preparePackageSession(skill, 'storyboard', undefined, 'tester')).toBeNull()
  expect(() =>
    preparePackageSession({ ...skill, persistedPackage: false }, 'storyboard', opts, 'tester'),
  ).toThrow()
  expect(() => preparePackageSession(skill, 'storyboard', opts, '')).toThrow()
  expect(preparePackageSession(skill, 'storyboard', opts, 'other')?.audit.skillId).toBe(skill.id)
  return preparePackageSession(skill, 'storyboard', opts, 'tester')!
}
afterEach(() => vi.unstubAllEnvs())
it('refuses unauthorized scripts on every separate request without executing a tool or auto-retrying', async () => {
  const s = session({ 'SKILL.md': 'prompt', 'references/test.md': 'abc' })
  const invoke = vi.fn(async () => ({ text: '{"tool":"run_skill_script","args":{}}', modelKey: 'test' }))
  await expect(runPackageRequest(s, 'test', '', invoke)).rejects.toThrow(/未授权/)
  expect(invoke).toHaveBeenCalledOnce()
  await expect(runPackageRequest(s, 'test', '', invoke)).rejects.toThrow(/未授权/)
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(s.audit.events.some(e => e.includes('run_skill_script'))).toBe(false)
})
