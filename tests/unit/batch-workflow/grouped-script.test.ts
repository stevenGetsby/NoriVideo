import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BoardModeControl } from '@/components/batch-workflow/stages/BoardModeControl'
import { buildOriginalScriptFromPastedText, type BatchItemDTO } from '@/lib/batch-workflow/types'
import { boardSource, groupedConflict, modeFor, verifyStrictShots } from '@/lib/batch-workflow/board-source'
import {
  buildStage4UpstreamUnits,
  compactStage4UnitPayload,
  partitionUpstreamUnitsForParallelStoryboard,
} from '@/lib/batch-workflow/executor'
const text = `制作说明
【分组总览】
大镜头01｜前奏｜00:00—00:16.5｜包含2个小镜头
【大镜头 01｜前奏】
总时间：00:00—00:16.50｜总时长：16.5秒
包含小镜头：2个
【场景段｜河边】
【小镜号 01-A｜原镜头01】
对应旁白/台词：小林：“出发吧！”（原句完整保留，连续覆盖两镜）
镜头时长：9秒（00:00—00:09）
画面动作：推船下水
【小镜号 01-B】
对应旁白/台词：承接上一镜，不重新起句。
镜头时长：7.5秒（00:09—00:16.50）
画面动作：船身摇晃
【镜组 2】
【子镜头 3】
时间码：00:16.50—00:20
画面：远去
花字：不展示
【核对信息】
全片总时长：20秒`
const parse = (pastedScript = text) => buildOriginalScriptFromPastedText({ pastedScript })
const item = {
  stageStates: { script_rewrite: { status: 'skipped' } },
  stageOutputs: {
    script_analysis: { sourceMode: 'pasted_script', fullScriptText: text, estimatedDurationSec: 900, beats: [] },
  },
} as unknown as BatchItemDTO

describe('multi-cut imports', () => {
  it('uses production groups only and starts with the first spoken line', () => {
    const source = boardSource(item)!
    expect(modeFor(item)).toBe('strict')
    expect(source.estimatedDurationSec).toBe(20)
    expect(source.beats.map((b) => b.cuts?.length)).toEqual([2, 1])
    expect(source.beats[0].dialogue).toBe('小林：“出发吧！”')
    expect(source.beats[0].cuts?.[1].carry).toBe(true)
    const units = buildStage4UpstreamUnits({ s1: source }).upstreamUnits
    expect(
      partitionUpstreamUnitsForParallelStoryboard({ units, maxShotDuration: 18, sourceKind: 'beats' }),
    ).toHaveLength(2)
    expect(compactStage4UnitPayload(units[1]).cuts).toEqual([expect.objectContaining({ start: 0, end: 3.5 })])
    expect(JSON.stringify(units.map(compactStage4UnitPayload))).not.toMatch(/分组总览|不展示|制作说明|核对信息/)
    expect(groupedConflict(source, 15)).toContain('16.5')
    expect(groupedConflict(source, 17)).toBeUndefined()
    const shots = units.map((u) => ({ durationSec: u.durationSec, sceneIndex: u.unitIndex, videoPrompt: '空镜' }))
    expect(() => verifyStrictShots(shots, units)).toThrow('原声')
    shots[0].videoPrompt = '“出发吧！”'
    expect(() => verifyStrictShots(shots, units)).not.toThrow()
  })
  it.each([
    ['00:09—', '00:08—'],
    ['2个\n【场景段', '3个\n【场景段'],
    ['20秒', '21秒'],
    ['01-B', '01-A'],
    ['00:16.50—00:20', '缺失'],
  ])('stops inconsistent groups %s', (a, b) => {
    const source = parse(text.replace(a, b))
    expect(source.groupIssue).toBeTruthy()
    expect(groupedConflict(source, 45)).toBeTruthy()
  })
  it('refuses a declared total smaller than the inferred timeline and mismatched group counts', () => {
    const source = (fullScriptText: string) =>
      boardSource({
        ...item,
        stageOutputs: { script_analysis: { ...item.stageOutputs.script_analysis!, fullScriptText } },
      })
    expect(source('全片总时长：10秒\n\n【镜头01】00:00-01:00\n画面：远山')?.groupIssue).toContain('偏差')
    expect(source('全片共3个大镜头\n' + text)?.groupIssue).toContain('数量')
    expect(source('原有4个小镜头\n' + text)?.groupIssue).toContain('数量')
  })
  it('accepts independent sequence and cut headings', () => {
    const source = parse('Sequence 1\nCut 1 00:00-00:03\nDialogue: L: “Hi”\nAction: Waves')
    expect(source.beats[0].cuts?.[0].line).toBe('L: “Hi”')
  })
  it('renders the source timeline and explicit duration control without generating', () => {
    const html = renderToStaticMarkup(
      createElement(BoardModeControl, {
        item,
        min: 2,
        max: 15,
        modelMax: 45,
        setCap: async () => {},
        issues: 0,
        disabled: false,
        reviewed: false,
        hasDraft: false,
      }),
    )
    for (const word of ['免费预览', '3 个小镜头', '承接上镜原声', '设为 17 秒', '仅保存设置'])
      expect(html).toContain(word)
  })
})
