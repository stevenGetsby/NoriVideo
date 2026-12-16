import { describe, expect, it } from 'vitest'
import { inlineAssetPrompt, isSkillToolText } from '@/lib/batch-workflow/asset-json-prompt'

const action = 'batch-workflow.asset_extraction'
const model = 'openlux::deepseek-v4.1-flash'
const prompt = [
  '# 资产抽取', '## 输出契约', '{', '-> 详见 `references/output.md`',
  '## Skill 目录与按需工具导航', 'run_skill_script', '---', '质量自查清单：逐项核对',
  '---', '【Agent Skill 渐进式披露目录 (example/)】', 'read_skill_file',
].join('\n')
const pkg = { files: { 'references/output.md': '{"items":[]}', 'scripts/validate.py': 'DO_NOT_INCLUDE' } }

describe('asset extraction with textual tool output', () => {
  it('expands the full contract once, keeps QC and drops the incomplete JSON preview and tool menu', () => {
    const result = inlineAssetPrompt(action, model, prompt, pkg)!
    expect(result).toContain('质量自查清单：逐项核对')
    expect(result).toContain('{"items":[]}')
    expect(result.match(/\{/g)).toHaveLength(1)
    expect(result).not.toMatch(/read_skill_file|run_skill_script|DO_NOT_INCLUDE|详见/)
  })
  it('preserves other models, stages, hand-authored prompts and incomplete or oversized packages', () => {
    expect(inlineAssetPrompt(action, 'another-model', prompt, pkg)).toBeNull()
    expect(inlineAssetPrompt('storyboard', model, prompt, pkg)).toBeNull()
    expect(inlineAssetPrompt(action, model, 'plain', pkg)).toBeNull()
    expect(inlineAssetPrompt(action, model, prompt, { files: {} })).toBeNull()
    expect(inlineAssetPrompt(action, model, prompt, { files: { 'references/output.md': 'x'.repeat(25000) } })).toBeNull()
  })
  it('recognizes DSML only at the start of the response', () => {
    expect(isSkillToolText('\n\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="read_skill_file">')).toBe(true)
    expect(isSkillToolText('{"items":["<｜｜DSML｜｜ calls>"]}')).toBe(false)
  })
})
