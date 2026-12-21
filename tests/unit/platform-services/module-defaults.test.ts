import { describe, it, expect } from 'vitest'
import { defaultGroups, validateModuleDefaults, viewerDefaults } from '@/lib/platform-services/module-defaults'
const routes = (['llm', 'image', 'video'] as const).map((type) => ({
  key: `nori::${type}`,
  type,
  targetModelKey: type === 'llm' ? 'openlux::gemini-3.6-flash' : `test::${type}`,
  enabled: true,
}))
const lists = {
  llm: [{ modelKey: 'nori::llm' }],
  video: [{ modelKey: 'team::video', mappedTargetModelKey: 'nori::video' }],
  image: [{ modelKey: 'test::image' }],
  vision: [{ modelKey: 'doubao-seed-2-1-pro' }],
}
const saved = {
  'workflow.videoModel': 'nori::video',
  'workflow.videoUnderstandingModel': 'doubao-seed-2-1-pro',
  'canvas.imageModel': 'nori::image',
  'canvas.textModel': 'nori::llm',
}
describe('module model choices', () => {
  it('rejects text-only routes for visual style analysis', () => {
    expect(() =>
      validateModuleDefaults(
        { 'writing.styleModel': 'nori::llm' },
        routes.map((r) => ({ ...r, targetModelKey: 'test::text' })),
      ),
    ).toThrow()
  })
  it('round trips all slots and clears a single slot', () => {
    const choices = Object.fromEntries(
      defaultGroups.flatMap((g) =>
        g.fields.map(([field, , type]) => [
          `${g.id}.${field}`,
          type === 'vision' ? 'gemini-3.8-flash' : `nori::${type}`,
        ]),
      ),
    )
    expect(validateModuleDefaults(choices, routes)).toEqual(choices)
    expect(validateModuleDefaults({ ...saved, 'canvas.textModel': '' }, routes)).not.toHaveProperty([
      'canvas.textModel',
    ])
  })
  it.each([
    { 'workflow.videoModel': 'nori::image' },
    { 'workflow.videoModel': 'test::video' },
    { 'workflow.videoUnderstandingModel': 'nori::llm' },
    { 'bad.key': 'nori::video' },
    { 'canvas.imageModel': 2 },
  ])('rejects invalid model, type and slot', (input) =>
    expect(() => validateModuleDefaults(input, routes)).toThrow(/SERVICE_CONFIG_INVALID/),
  )
  it('returns only the requested scope with team aliases, never provider keys', () => {
    expect(viewerDefaults('workflow', saved, routes, false, lists)).toEqual({
      videoModel: 'team::video',
      videoUnderstandingModel: 'doubao-seed-2-1-pro',
    })
    expect(viewerDefaults('canvas', saved, routes, false, lists)).toEqual({ textModel: 'nori::llm' })
    expect(viewerDefaults('canvas', saved, routes, true, lists)).toEqual({
      textModel: 'nori::llm',
      imageModel: 'test::image',
    })
    expect(viewerDefaults('toolbox', saved, routes, false, lists)).toEqual({})
  })
  it('never revives a disabled route or an unavailable option', () => {
    const off = routes.map((r) => ({ ...r, enabled: false }))
    expect(() => validateModuleDefaults(saved, off)).toThrow()
    expect(validateModuleDefaults(saved, off, saved)).toEqual({
      'workflow.videoUnderstandingModel': 'doubao-seed-2-1-pro',
    })
    expect(
      viewerDefaults('workflow', saved, off, false, { ...lists, vision: [{ ...lists.vision[0], available: false }] }),
    ).toEqual({})
  })
})
