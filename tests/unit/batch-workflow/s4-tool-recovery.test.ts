import { expect, it } from 'vitest'
import { inlineAssetPrompt, isSkillToolText } from '@/lib/batch-workflow/asset-json-prompt'
import { legacyBoardRecovery } from '@/lib/batch-workflow/legacy-board-checkpoint'
import { buildOriginalScriptFromPastedText } from '@/lib/batch-workflow/types'

const model = 'openlux::deepseek-v4.1-flash'
const prompt = ['# S4', '-> 详见 `references/board.md`', '## Skill 目录与按需工具导航',
  'run_skill_script', '---', '质量自查清单：检查对白', '---', '【Agent Skill 渐进式披露目录 (test/)】',
  'read_skill_file', '当核心指令已足以精准完成输出时可直接输出最终合法 JSON；遇到细则边界、格式模板或自检需求时再按需调取对应文件/脚本。',
  '', '---', '', '保留镜头衔接及时间预算'].join('\n')
const pkg = { files: { 'references/board.md': '逐镜规则', 'assets/output-schema.json': '{"shots":[]}', 'scripts/test.py': 'SECRET_SCRIPT' } }

it.each(['batch-workflow.storyboard', 'batch-workflow.storyboard.chunk_7', 'batch-workflow.storyboard.chunk_43'])('expands only the reference menu in %s', action => {
  const result = inlineAssetPrompt(action, model, prompt, pkg)!
  expect(result).toContain('逐镜规则')
  expect(result).toContain('检查对白')
  expect(result).toContain('保留镜头衔接及时间预算')
  expect(result).toContain('shots')
  expect(result).not.toMatch(/read_skill_file|run_skill_script|资产 JSON|SECRET_SCRIPT|详见/)
  expect(inlineAssetPrompt(action, 'other', prompt, pkg)).toBeNull()
  expect(inlineAssetPrompt(action, model, prompt.replace('board.md','missing.md'), pkg)).toBeNull()
  expect(inlineAssetPrompt(action, model, prompt.replace('当核心指令','未知结尾'), pkg)).toBeNull()
})

it.each(['\n<｜DSML｜ calls>\n<｜DSML｜ invoke name="read_skill_file">', '<|DSML| invoke name="read_skill_file">', '<tool_call>\nread_skill_file', '```xml\n<tool_calls><tool_call>', '<function_calls><invoke name="read_skill_file">'])('identifies a tool envelope %s', value => {
  expect(isSkillToolText(value)).toBe(true)
  expect(isSkillToolText(JSON.stringify({shots:[{videoPrompt:value}]}))).toBe(false)
})

it.each(['【小林】\n语气：焦急\n台词：明天8:30见', '人物：小林\n情绪：焦急\n对白：明天8:30见', '| 人物 | 情绪 | 对白 |\n| --- | --- | --- |\n| 小林 | 焦急 | 明天8:30见 |', '人物 | 语气 | 台词\n小林 | 焦急 | 明天8:30见'])('preserves speaker and clock in %s', pastedScript => {
  const result = buildOriginalScriptFromPastedText({pastedScript})
  expect(result.fullScriptText).toBe(pastedScript)
  expect(result.beats.flatMap(b => b.dialogueLines ?? [])).toMatchObject([{speaker:'小林',text:'明天8:30见',emotion:'焦急'}])
})

it('does not treat a scene marker as a speaker, or carry a speaker into the next scene', () => {
  const result = buildOriginalScriptFromPastedText({ pastedScript: '【小林】\n语气：焦急\n台词：回来\n\n【场景2】\n台词：关门' })
  expect(result.beats.flatMap(b => b.dialogueLines ?? []).map(d => d.speaker)).toEqual(['小林', '对白'])
})

it('keeps dialogue records in table order and does not consume the next action', () => {
  const result = buildOriginalScriptFromPastedText({ pastedScript: '对白|人物\n回来|小林\n去哪|阿明\n动作：转身' })
  expect(result.beats.flatMap(b => b.dialogueLines ?? []).map(d => d.speaker)).toEqual(['小林', '阿明'])
  expect(result.beats.at(-1)?.visualAction).toContain('转身')
})

it('drops stale, invalid, oversized and complete recovery snapshots', () => {
  const segment = { index: 1, key: 'a', shots: [{ sceneIndex: 1 }], pacingStyle: '' }
  const saved = { plan: 'plan', segments: [segment] }
  expect(legacyBoardRecovery('changed', 2, saved).partial()).toBeUndefined()
  const stale = legacyBoardRecovery('plan', 2, saved)
  expect(stale.reuse(1, 'b', () => {})).toBeUndefined()
  expect(stale.partial()).toBeUndefined()
  const invalid = legacyBoardRecovery('plan', 2, saved)
  expect(invalid.reuse(1, 'a', () => { throw Error('invalid coverage') })).toBeUndefined()
  expect(invalid.partial()).toBeUndefined()
  const full = legacyBoardRecovery('plan', 2, saved)
  full.remember({ ...segment, index: 2 })
  expect(full.partial()).toBeUndefined()
  const large = legacyBoardRecovery('plan', 2)
  large.remember({ ...segment, shots: [{ videoPrompt: 'x'.repeat(1_000_001) }] })
  expect(large.partial()).toBeUndefined()
})
