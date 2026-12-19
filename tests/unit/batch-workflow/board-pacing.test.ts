import { it, expect } from 'vitest'
import { clipPlan, pacingInstruction, pacingError, distributeTarget } from '@/lib/batch-workflow/board-pacing'
import { preparePackageSession } from '@/lib/batch-workflow/package-agent'
import type { WorkflowSkillDTO } from '@/lib/batch-workflow/types'

const seconds = Array.from({ length: 12 }, (_, i) => 4 + i)
const range = { clipStrategy: 'range', clipMinSec: 6, clipMaxSec: 8 } as const
it('estimates generated clips separately from internal cuts and keeps short endings legal', () => {
  const plan = clipPlan({}, seconds, 30)
  expect(plan).toMatchObject({ min: 10, max: 15, estimate: '2–3' })
  expect(clipPlan({}, [4, 8, 12, 15], 30).preferred).toEqual([12, 15])
  expect(clipPlan({}, seconds, 5).estimate).toBe('')
  const prompt = pacingInstruction({ clipStrategy: 'fill' }, seconds, 30)
  expect(prompt).toContain('2–3 个生成片段')
  expect(prompt).toContain('内部小镜头')
  expect(prompt).toContain('收尾可用较短')
})
it('allows a narrow range while respecting selected model seconds', () => {
  expect(clipPlan(range, seconds, 30).estimate).toBe('4–5')
  expect(pacingInstruction(range, seconds, 30)).toContain('6、7、8 秒')
  expect(pacingError(range, seconds)).toBeUndefined()
  expect(pacingError(range, [4, 8, 12])).toContain('模型')
  expect(pacingError({ ...range, clipMaxSec: 5 })).toBeTruthy()
  expect(pacingError({ ...range, clipMinSec: null })).toBeTruthy()
  expect(pacingError({ clipStrategy: 'other' as never })).toBeTruthy()
  for (const boardTargetSec of [0, -1, 2, 3.1, Infinity, 5000])
    expect(pacingError({ boardTargetSec }, seconds)).toBeTruthy()
})
it('does not override strict restoration or impose a range in auto mode', () => {
  expect(pacingInstruction({ ...range, boardMode: 'strict' }, seconds, 30)).toBe('')
  expect(pacingInstruction({ clipStrategy: 'auto' }, seconds, 30)).not.toMatch(/多切镜|优先选择/)
  expect(pacingInstruction({}, seconds, 30)).toBe('')
})
it('allocates the exact target across long-form chunks without changing the source', () => {
  const chunks = [8, 13, 9].map((targetSec) => ({ targetSec }))
  expect(distributeTarget(chunks, 40).map((c) => c.targetSec)).toEqual([11, 17, 12])
  expect(distributeTarget(chunks, null)).toBe(chunks)
  expect(chunks.map((c) => c.targetSec)).toEqual([8, 13, 9])
})
it('retains the original prompt generation on old resumptions', () => {
  const skill = {
    id: 'pkg',
    stage: 'storyboard',
    version: 1,
    persistedPackage: true,
    skillPackage: { files: { 'SKILL.md': '# Plan' } },
  } as WorkflowSkillDTO
  const opts = { id: 'pkg', version: 1, paths: [], limit: 16, instruction: '' }
  const session = preparePackageSession(skill, 'storyboard', opts, 'operator')!
  expect(session.audit.pacingVersion).toBe(1)
  session.audit.requests = 1
  session.audit.turns = [{ action: 'batch-workflow.storyboard', inputHash: 'key', text: '{}', modelKey: 'test' }]
  const resume = () =>
    preparePackageSession(skill, 'storyboard', { ...opts, resume: true }, 'operator', session.audit)!
  expect(resume().audit.pacingVersion).toBe(1)
  delete session.audit.pacingVersion
  expect(resume().audit.pacingVersion).toBeUndefined()
})
