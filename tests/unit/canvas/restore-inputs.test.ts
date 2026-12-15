import { describe, expect, it } from 'vitest'
import { inspectInputs, scan } from '@/features/canvas/branch-inputs'
import { toggleShot, type ShotVoices } from '@/features/canvas/shot-voices'
import { historyPromptPatch } from '@/features/canvas/history-prompt'
import { composeVideoText } from '@/features/canvas/video-text'
import type { CanvasFlowNode } from '@/features/canvas/editor-types'

const refs = [
  { id: 'coat', voice: 'shared' },
  { id: 'suit', voice: 'shared' },
]
function graph(shotVoices?: ShotVoices, prompt = 'A', legacyMuted = false) {
  const nodes = refs.map(({ id, voice }) => ({
    id,
    type: 'image',
    position: { x: 0, y: 0 },
    data: { materialId: id, voiceDetached: legacyMuted, sourceMetadata: { voiceMaterialId: voice } },
  }))
  const target = (id: string, referenceNodeIds: string[]) => ({
    id,
    type: 'video',
    position: { x: 0, y: 0 },
    data: {
      contentUrl: id,
      prompt: id === 'shot' ? prompt : '',
      shotVoices: id === 'shot' ? shotVoices : undefined,
      generation: { modelKey: 'video', referenceNodeIds },
    },
  })
  return inspectInputs(
    [
      ...nodes,
      target(
        'shot',
        refs.map((r) => r.id),
      ),
      target('child', ['shot']),
    ] as CanvasFlowNode[],
    [],
  )
}

describe('shot voice change detection', () => {
  it.each([true, false])('clears downstream changes on restore, mute all = %s', (all) => {
    const base = scan(graph(), {}).next
    const off = toggleShot(undefined, refs, all ? undefined : 'coat', false)
    const muted = scan(graph(off), base)
    expect([...muted.changed]).toEqual(['shot', 'child'])
    const on = toggleShot(off, refs, all ? undefined : 'suit', true)
    expect(scan(graph(on), muted.next).changed.size).toBe(0)
    expect(scan(graph(on, 'B'), muted.next).reasons.get('shot')).toEqual(['提示词已修改'])
  })
  it('respects legacy muted defaults and ignores unrelated overrides', () => {
    const base = scan(graph(undefined, 'A', true), {}).next
    expect(scan(graph({ overrides: { extra: true } }, 'A', true), base).changed.size).toBe(0)
    expect(scan(graph({ overrides: { coat: true } }, 'A', true), base).changed.has('shot')).toBe(true)
  })
})

describe('history prompt restoration', () => {
  const entry = { id: '1', status: 'ready' as const, createdAt: '2026-01-01', source: 'generation' as const }
  it('restores the draft without duplicating canvas style or video prefix', () => {
    const prompt = composeVideoText('Scene A', 'Intro', 'Style')
    expect(historyPromptPatch({ ...entry, prompt }, 'video')).toEqual({ prompt: 'Scene A' })
    expect(historyPromptPatch({ ...entry, prompt: 'Scene B' }, 'image')).toEqual({ prompt: 'Scene B' })
    expect(historyPromptPatch({ ...entry, prompt: '' }, 'video')).toEqual({ prompt: '' })
  })
  it('keeps the draft for uploads and versions without a recorded prompt', () => {
    expect(historyPromptPatch(entry, 'video')).toEqual({})
    expect(historyPromptPatch({ ...entry, source: 'upload', prompt: '本地替换内容' }, 'video')).toEqual({})
  })
})
