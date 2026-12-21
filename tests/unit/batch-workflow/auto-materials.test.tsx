// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PackageStageControl } from '@/components/batch-workflow/PackageStageControl'
import { planReferences, suggestReferences } from '@/lib/batch-workflow/reference-plan'
import { adaptStageRows, PackageFormatError } from '@/lib/batch-workflow/skill-output'
import { spokenText } from '@/lib/skill-agent/shot-timeline.mjs'
import type { BatchItemDTO } from '@/lib/batch-workflow/types'
import { workflowSkill } from './workflow-skill.fixture'
vi.mock('@/lib/ui/feedback', () => ({ confirmAction: vi.fn(async () => true) }))
const main = '[cloud](docs/weather.md) for weather scenes'
const files = {
  'SKILL.md': main,
  'docs/weather.md': 'Must read `light.md`',
  'docs/light.md': 'Must read `weather.md`',
}
const picks = suggestReferences(main, files, [], 'weather')
it('adds complete local dependencies once or skips the group', () => {
  const p = planReferences(files, [], picks)
  expect(p.paths).toEqual(['docs/weather.md', 'docs/light.md'])
  expect(planReferences(files, [], picks, p.chars - 1).paths).toEqual([])
  expect(planReferences({ ...files, 'docs/light.md': '' }, [], picks).skipped[0]).toContain('缺少')
  expect(planReferences(files, ['docs/light.md'], picks).paths).toEqual(['docs/weather.md'])
  expect(suggestReferences('Never read ' + main, files, [], 'weather')).toEqual([])
})
it('sends only the previewed paths after opt-in and preserves manual settings when turned off', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const skill = workflowSkill({
    id: 'mini',
    stage: 'asset_extraction',
    packageOrigin: 'stored',
    version: 1,
    persistedPackage: true,
    skillPackage: { files },
  })
  const item = {
    stageOutputs: {},
    stageStates: {},
    inputPayload: { pastedScript: 'weather' },
  } as unknown as BatchItemDTO
  const onRun = vi.fn(async () => {}),
    host = document.createElement('div'),
    root = createRoot(host)
  try {
    await act(async () => root.render(<PackageStageControl item={item} manual skill={skill} onRun={onRun} />))
    await act(async () => host.querySelector('button')!.click())
    const dialog = document.querySelector('[aria-label="安装包执行"]')!
    const smart = Array.from(dialog.querySelectorAll('label'))
      .find((l) => l.textContent?.includes('智能预载'))!
      .querySelector('input')!
    expect(smart.checked).toBe(false)
    await act(async () => smart.click())
    expect(dialog.textContent).toContain('自动加入 · docs/light.md')
    await act(async () => smart.click())
    expect(dialog.textContent).toContain('随主指令预载 0 份')
    await act(async () => smart.click())
    expect(onRun).not.toHaveBeenCalled()
    await act(async () =>
      Array.from(dialog.querySelectorAll('button'))
        .find((b) => b.textContent?.includes('按安装包运行'))!
        .click(),
    )
    expect(onRun).toHaveBeenCalledWith({
      packageAgentV2: expect.objectContaining({ paths: ['docs/weather.md', 'docs/light.md'] }),
    })
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
const shot = { shotId: 's', sceneIndex: 1, durationSec: 2, videoPrompt: '夜色', negativeConstraints: ['无字幕'] }
const adapt = (raw: string) => adaptStageRows('storyboard', 'batch-workflow.storyboard.chunk_1', raw)
it.each([
  ['storyboard', 'shots', shot],
  ['asset_extraction', 'items', { id: 'a', name: 'A', kind: 'prop', imagePrompt: 'blue' }],
  ['script_rewrite', 'scenes', { sceneIndex: 1, location: 'A', beat: 'B', visualAction: 'C', durationSec: 1 }],
] as const)('wraps one %s row without changing fields', (stage, key, row) => {
  expect(adaptStageRows(stage, 'batch-workflow.' + stage, JSON.stringify(row))?.json).toEqual({ [key]: [row] })
})
it('never reinterprets wrappers, tools, ambiguous objects or partial rows', () => {
  for (const obj of [
    { shots: [shot] },
    { ...shot, tool: 'read_skill_file' },
    { ...shot, extra: '?' },
    { ...shot, sceneIndex: undefined },
  ])
    expect(adapt(JSON.stringify(obj))).toBeUndefined()
  expect(() => adapt(JSON.stringify(shot).replace('{', '{"shotId":"x",'))).toThrow(PackageFormatError)
  expect(adaptStageRows('storyboard', 'batch-workflow.storyboard.review', JSON.stringify(shot))).toBeUndefined()
})
it('accepts numbered sections without synthesising missing fields', () => {
  const section = '## 镜头 1\n镜头ID: A\n场号: 1\n时长: 2秒\n视频提示词: 窗外：清晨'
  expect(
    adapt(section + '\n## Shot 2\nshotId: B\nsceneIndex: 2\ndurationSec: 3\nvideoPrompt: sunny')?.json.shots,
  ).toHaveLength(2)
  for (const extra of ['场号: 3', '## Shot 2', 'tool: read', '未标明归属'])
    expect(() => adapt(section + '\n' + extra)).toThrow(PackageFormatError)
})
it('keeps explicit questions with reaction cues and separates similes and projected labels', () => {
  expect(spokenText('甲重复确认：“明早？”表情紧张。站在如“浮冰”般的地面。“危险”警示光标。')).toBe('明早')
  expect(spokenText('甲说“起来”。上一句“起来”尾音自然延续，不重新起句。')).toBe('起来')
  expect(spokenText('甲说“起来”。乙说“起来”尾音自然延续，不重新起句。')).toBe('起来起来')
  expect(spokenText('甲说“起来”。“起来”尾音很轻。另一句不重复。')).toBe('起来起来')
  expect(spokenText('乙说“浮冰”。甲反问“危险？”表情凝重。')).toBe('浮冰危险')
})
