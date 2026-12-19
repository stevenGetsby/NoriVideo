import { expect, it, vi } from 'vitest'
import { stageEngine } from '@/lib/batch-workflow/stage-engine'
import { serverMaterials } from '@/lib/batch-workflow/server-materials'
import { preparePackageSession } from '@/lib/batch-workflow/package-agent'
import { hydrateWorkflowSkillWithPackage } from '@/lib/batch-workflow/skill-package-store'
import { mergeBuiltinWithPlatformOverrides, toWorkflowSkillSummary } from '@/lib/batch-workflow/service'
import { sanitizePublicLifecycleEvent } from '@/lib/task/public-presentation'
import type { BatchItemDTO, WorkflowSkillDTO } from '@/lib/batch-workflow/types'

const findMany = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: { workflowSkillPackage: { findMany } } }))
const main = '必读 `base.md`\n[声音](refs/b.md) 用于对白、口型'
const files = { 'SKILL.md': main, 'base.md': 'BASE_ONLY', 'refs/b.md': 'SOUND_ONLY' }
const item = {
  stageOutputs: {},
  stageStates: {},
  inputPayload: { pastedScript: '对白与口型' },
} as unknown as BatchItemDTO

it.each(['script_rewrite', 'asset_extraction', 'storyboard'] as const)(
  'keeps installed %s through platform alias resolution and summary-only execution',
  async (stage) => {
    const row = {
      id: 'db-key',
      isBuiltin: true,
      userId: null,
      name: 'Sample',
      stage,
      slug: 'sample-stage',
      systemPrompt: 'private',
      version: 2,
    } as WorkflowSkillDTO
    findMany.mockResolvedValue([{ skillId: row.id, dirName: 'demo', files }])
    const full = (await hydrateWorkflowSkillWithPackage(row))!
    for (const base of [[], [{ ...row, id: 'builtin-skill:sample-stage' }]]) {
      const alias = mergeBuiltinWithPlatformOverrides([full], base)[0]
      const resolved = (await hydrateWorkflowSkillWithPackage(alias))!
      expect(resolved.skillPackage?.files['refs/b.md']).toBe('SOUND_ONLY')
      const summary = toWorkflowSkillSummary(resolved) as WorkflowSkillDTO
      expect(JSON.stringify(summary)).not.toMatch(/private|SOUND_ONLY|SKILL.md/)
      expect(stageEngine(summary, stage, 'skill_package', true)).toBe('package_agent')
      const opts = { id: resolved.id, version: 2, limit: 16, instruction: '' }
      const plan = serverMaterials(resolved, stage, 'skill_package', true, item, { ...opts, smart: true })
      expect(plan.paths).toEqual(['base.md', 'refs/b.md'])
      expect(preparePackageSession(resolved, stage, plan, 'personal')?.prompt).toContain('SOUND_ONLY')
      expect(serverMaterials(resolved, stage, undefined, true, item, opts).paths).toEqual(['base.md'])
      expect(() => serverMaterials(resolved, stage, undefined, true, item, { ...opts, id: 'foreign' })).toThrow()
      expect(() => serverMaterials(resolved, stage, 'system_prompt', true, item, opts)).toThrow()
      expect(() => serverMaterials(resolved, stage, undefined, false, item, opts)).toThrow()
      expect(() => preparePackageSession(summary, stage, plan, 'personal')).toThrow()
    }
  },
)

it('removes package paths and instructions from public task events', () => {
  const event = {
    payload: {
      stageParamsOverride: { packageAgentV2: { paths: ['private.md'], instruction: 'PRIVATE' }, tone: 'normal' },
    },
  }
  expect(sanitizePublicLifecycleEvent(event).payload.stageParamsOverride).toEqual({
    packageAgentV2: null,
    tone: 'normal',
  })
})
