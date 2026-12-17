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
  it('inlines native modular skill packages (without legacy 详见 links) and strips progressive tool manifest', () => {
    const modularPrompt = [
      '# Skill: S3-实体归并 (ae-commerce-product-cast · asset_extraction)',
      '只输出一个 JSON 对象。',
      '## Skill 目录与按需参考（Progressive Disclosure）',
      '- `references/causal-state-splitting.md`：拆分细则',
      '- `assets/output-schema.json`：输出结构',
      '---',
      '质量自查清单（请在输出前逐项确认）：\n1. 数量不限',
      '---',
      '【Agent Skill 渐进式披露目录 (ae-commerce-product-cast/)】',
      '- `read_skill_file({ path })`',
    ].join('\n\n')
    const modularPkg = {
      files: {
        'SKILL.md': '# Skill',
        'references/causal-state-splitting.md': '因果拆分正文',
        'assets/output-schema.json': '{"assets":[]}',
        'scripts/helper.py': 'DO_NOT_INLINE_PYTHON',
      },
    }
    const result = inlineAssetPrompt(action, model, modularPrompt, modularPkg)!
    expect(result).toContain('因果拆分正文')
    expect(result).toContain('{"assets":[]}')
    expect(result).toContain('质量自查清单（请在输出前逐项确认）：\n1. 数量不限')
    expect(result).not.toMatch(/read_skill_file|渐进式披露目录|按需参考|DO_NOT_INLINE_PYTHON/)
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
