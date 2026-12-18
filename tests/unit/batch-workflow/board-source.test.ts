import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildOriginalScriptFromPastedText, type BatchItemDTO } from '@/lib/batch-workflow/types'
import {
  boardFindings,
  boardScenes,
  boardSource,
  fitTime,
  modeFor,
  promptCamera,
  verifyStrictShots,
} from '@/lib/batch-workflow/board-source'
import {
  buildStage4UpstreamUnits,
  compactStage4UnitPayload,
  buildStage4ParallelChunkPrompts,
  normalizeStage4Storyboard,
} from '@/lib/batch-workflow/executor'
import { BoardModeControl } from '@/components/batch-workflow/stages/BoardModeControl'
import { dialogueWarnings } from '@/lib/batch-workflow/board-direction'
import { auditStage } from '@/lib/batch-workflow/package-agent'
const text = `【制作说明】
主题：小镇 | 总时长：180秒

场景编号：A，B

══════
【镜头01】00:00-00:03
景别：特写
运镜：静止
场景：车站
画面描述：雨水滴落。
微表情：皱眉
台词：（无）
节奏：留白
花字：后期内容
与下一镜头衔接：切
【镜头02】00:03,000-00:04.500
景别：全景
运镜：缓慢拉升
画面描述：小舟远去。
台词：小林：“再见！”
台词情绪：平静`
const old = {
  stageStates: { script_rewrite: { status: 'skipped' } },
  stageOutputs: {
    script_analysis: { sourceMode: 'pasted_script', fullScriptText: text, estimatedDurationSec: 90, beats: [] },
    script_rewrite: { scenes: [{ sceneIndex: 99 }] },
  },
  inputPayload: { pastedScript: text },
} as unknown as BatchItemDTO
const videoCaps = { durationRange: { allowed: [2, 3, 4, 6], min: 2, max: 6 }, supportsFirstLastFrame: true }
const shots = [
  { sceneIndex: 1, shotIndex: 1, durationSec: 3, videoPrompt: '特写，固定机位，雨水滴落。' },
  { sceneIndex: 2, shotIndex: 2, durationSec: 2, videoPrompt: '全景，镜头缓慢上升，小林说“再见！”' },
]
const board = () =>
  normalizeStage4Storyboard({
    item: old,
    videoCaps,
    raw: { shots },
    modelConfig: {},
    videoModelKey: 'fixture',
  } as any)
describe('imported storyboard contract', () => {
  it('recovers timed shots from legacy snapshots without mutating the source', () => {
    const a = boardSource(old)!
    expect(a.fullScriptText).toBe(text)
    expect(a.beats).toHaveLength(2)
    expect(a.estimatedDurationSec).toBe(4.5)
    expect(a.beats[0].dialogue).toBe('')
    expect(a.beats[0].directions?.['微表情']).toBe('皱眉')
    expect(a.beats[1].dialogue).toBe('小林：“再见！”')
    expect(a.characters.map((x) => x.name)).toEqual(['小林'])
    expect(a.beats[1].timecode).toBe('00:03 - 00:04.5')
    expect(old.stageOutputs.script_analysis?.estimatedDurationSec).toBe(90)
    const u = buildStage4UpstreamUnits({ s1: a })
    expect(u.upstreamUnits.map((x) => x.durationSec)).toEqual([3, 1.5])
    expect(JSON.stringify(u.upstreamUnits.map(compactStage4UnitPayload))).not.toContain('后期内容')
    expect(boardScenes(old)?.map((s) => s.sceneIndex)).toEqual([1, 2])
    expect(modeFor(old)).toBe('strict')
    expect(modeFor(old, 'free')).toBe('free')
  })
  it('retains ordinary prose, real rewritten scenes and decimal start times', () => {
    const parsed = (pastedScript: string) => buildOriginalScriptFromPastedText({ pastedScript })
    expect(modeFor(old, undefined, parsed('山间下起了雨。'))).toBe('director')
    expect(parsed('Shot 2 01:02:03.250 --> 01:02:05.75\n动作：起身').beats[0].startSec).toBe(3723.25)
    expect(boardScenes({ ...old, stageStates: {} as any })?.[0].sceneIndex).toBe(99)
  })
  it('locks count, order, timing and forbids merging in strict mode', () => {
    const units = [
      { unitIndex: 1, durationSec: 3 },
      { unitIndex: 2, durationSec: 2 },
    ]
    expect(() => verifyStrictShots(shots, units)).not.toThrow()
    for (const bad of [
      shots.slice(1),
      shots.slice().reverse(),
      [{ ...shots[0], durationSec: 4 }, shots[1]],
      [{ ...shots[0], sceneEndIndex: 2 }, shots[1]],
    ])
      expect(() => verifyStrictShots(bad, units)).toThrow('严格还原')
    expect(fitTime(5, [2, 4, 6])).toBe(6)
    expect(() => fitTime(1, [])).toThrow()
    const p = buildStage4ParallelChunkPrompts({
      stageParams: { boardMode: 'strict' },
      skill: { systemPrompt: 'director' },
      chunk: {
        units: buildStage4UpstreamUnits({ s1: boardSource(old) }).upstreamUnits,
        targetSec: 5,
        startUnitIndex: 1,
        endUnitIndex: 2,
      },
      visualStyle: {},
      videoCaps,
      maxShotDuration: 6,
    } as any)
    expect(p.systemPrompt).toContain('严格还原')
    expect(p.systemPrompt).not.toContain('必须合并进')
    expect(p.userPrompt).toContain('逐条生成 2 镜')
  })
  it('uses camera evidence and flags ambiguous fields and source conflicts', () => {
    const b = board()
    expect(b.shots[0].shotType).toBe('特写')
    expect(b.shots[1].cameraMovement).toBe('缓慢上升')
    expect(promptCamera('他说“请给特写”，气球缓慢上升。').cameraMovement).toBeUndefined()
    expect(boardFindings(old, b.shots)).toEqual([])
    const warnings = boardFindings(old, [
      { ...b.shots[0], durationSec: 9, shotType: '中景', videoPrompt: '日内街头，特写，十盏灯。' },
    ]).join(' ')
    for (const token of ['偏差', '来源编号', '景别', '多个对象', '内外景']) expect(warnings).toContain(token)
  })
  it('checks imported dialogue and does not invent missing lines for silent shots', () => {
    const b = board()
    b.shots[1].videoPrompt = '全景，镜头缓慢上升，小林说“你好！”'
    const audit = auditStage({ audit: { events: [], issues: [] } } as any, 'storyboard', b, old)
    expect(audit.issues.join(' ')).toContain('对白与确认稿不一致')
    expect(audit.issues.join(' ')).not.toContain('未提供确认稿')
  })
  it('only checks lines present in the source and leaves the silent shot alone', () => {
    const draft = board().shots
    draft[1].videoPrompt = '镜头缓慢上升。'
    const warnings = dialogueWarnings(draft, old)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('第 2 镜')
  })
  it('keeps labelled blank lines together and measures an excerpt from its duration', () => {
    const parsed = buildOriginalScriptFromPastedText({
      pastedScript: '【分镜 3】01:02.5-01:05\n景别：全景\n\n画面描述：日落\n\n台词：回家吧。',
    })
    expect(parsed.estimatedDurationSec).toBe(2.5)
    expect(parsed.beats).toHaveLength(1)
    expect(parsed.characters).toHaveLength(0)
    expect(parsed.beats[0].dialogue).toContain('回家吧。')
  })
  it('previews duration conflicts and separates the saved draft from the next generation', () => {
    const html = renderToStaticMarkup(
      createElement(BoardModeControl, {
        item: old,
        min: 2,
        max: 6,
        options: [2, 3, 4, 6],
        disabled: false,
        hasDraft: true,
        reviewed: false,
        issues: 2,
      }),
    )
    for (const token of ['1.5 → 2 秒', '共 5 秒', '当前稿未经独立复核', '下次生成', '2 项待核对'])
      expect(html).toContain(token)
  })
})
