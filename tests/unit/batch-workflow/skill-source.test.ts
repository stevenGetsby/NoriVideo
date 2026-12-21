import { it, expect } from 'vitest'
import {
  newSkillPreferences,
  stageSource,
  selectSkillSource,
  SKILL_STEPS,
} from '@/lib/batch-workflow/skill-source'
import {
  parseSkillPackageFileEntries,
} from '@/lib/batch-workflow/skill-package-archive'
import { workflowSkill } from './workflow-skill.fixture'
const entry = (relativePath: string, content = '示例') => ({ relativePath, content: Buffer.from(content) })
const settings = { fallbackStage: 'script_analysis' as const }
const main = '---\nname: demo\ndescription: demo\n---\n视频反推'
it('accepts one unambiguous root under nested wrappers and skips metadata', () => {
  const result = parseSkillPackageFileEntries(
    [
      entry('解压目录/.DS_Store'),
      entry('解压目录/demo/SKILL.md', main),
      entry('解压目录/demo/references/中文.md'),
    ],
    settings,
  )
  expect(result.skillPackage.files['references/中文.md']).toBe('示例')
  expect(result.skillPackage.frontmatter.stage).toBe('script_analysis')
})
it('does not combine sibling packages, silently include neighbours or allow traversal', () => {
  for (const extra of ['b/SKILL.md', 'notes.md', 'a/../escape.md', 'a/skill.md'])
    expect(() =>
      parseSkillPackageFileEntries([entry('a/SKILL.md', main), entry(extra, main)], settings),
    ).toThrow()
  expect(() => parseSkillPackageFileEntries([entry('x/no.md')], settings)).toThrow(/SKILL.md/)
})
it('initializes four independent steps while preserving legacy bindings', () => {
  const stages = newSkillPreferences('skill_package')
  expect(Object.keys(stages)).toEqual(SKILL_STEPS)
  stages.script_rewrite!.skillSource = 'system_prompt'
  expect(stageSource(stages, 'storyboard')).toBe('skill_package')
  expect(stageSource(stages, 'video_gen')).toBeUndefined()
  const old = workflowSkill({
    stage: 'script_rewrite',
    systemPrompt: 'abc',
    skillPackage: { files: { 'references/a.md': 'def' } },
  })
  expect(old.skillPackage?.files).toEqual({ 'references/a.md': 'def' })
  expect(old.persistedPackage).toBeUndefined()
  expect(selectSkillSource(old, stageSource({}, 'script_rewrite'))).toBe(old)
  expect(selectSkillSource(old, 'system_prompt')?.skillPackage).toBeNull()
  expect(selectSkillSource(old, 'skill_package')?.skillPackage).toBe(old.skillPackage)
})
