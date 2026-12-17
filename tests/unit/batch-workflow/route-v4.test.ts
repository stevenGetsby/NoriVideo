import { describe, expect, it } from 'vitest'
import { calls } from '@/lib/skill-agent/runtime.mjs'
import { inspectRequiredReferences } from '@/lib/batch-workflow/stage-engine'

const instructions = `必读 references/base.md
- 原创：references/original.md → references/other.md
- 洗稿：references/story.md → （重点场景）references/block.md → references/base.md
所有完整剧情任务读取 references/beat.md。先用 templates/scene.md 做内部规划。
按需读取 references/optional.md`

describe('S2 package routing', () => {
  it('combines the active route with general requirements and reports missing paths without enabling other modes', () => {
    const files = Object.fromEntries(['base','story','block','original','optional'].map(k => [`references/${k}.md`,k]))
    files['templates/scene.md'] = 'card'
    const plan = inspectRequiredReferences(instructions, files, 'script_rewrite')
    expect(plan.required).toEqual(['references/story.md','references/block.md','references/base.md','templates/scene.md'])
    expect(plan.missing).toEqual(['references/beat.md'])
    expect(inspectRequiredReferences(instructions, files, 'storyboard').required).toEqual(['references/base.md'])
  })
  it('accepts the actual newline envelope as a single read-only tool', () => {
    expect(calls({ content: '\n\nread_skill_file\n{"path":"tests/fixtures/s2-batch.json"}' })).toEqual([{ tool: 'read_skill_file', args: { path: 'tests/fixtures/s2-batch.json' } }])
  })
  it.each(['read_skill_file\n{} extra', 'read_skill_file\n[]', 'read_skill_file\n{"path":"../x"}', 'read_skill_file\n{"path":"a","other":1}', 'ask_user\n{"question":""}', 'read_skill_file\n{}\n{}','run_skill_script\n{}'])('rejects malformed or unauthorized bare calls %s', content => {
    expect(() => calls({ content })).toThrow()
  })
})
