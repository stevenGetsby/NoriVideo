import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as service from '@/lib/service-config'
import { mergeQuotes } from '@/lib/providers/bopbop/quotes'
import { bopReport, syncBop } from '@/lib/providers/bopbop/pricing-sync'
import { calcImage, calcUpstreamImage, calcUpstreamVideo, calcVideo } from '@/lib/billing/cost'
import { mediaRules, checkMedia } from '@/lib/canvas/media-rules'
import { generationFailure } from '@/lib/errors/generation-failure'

const item = (id: string, price: number, unit = 'second') => ({
  id,
  currency: 'CNY',
  price_unit: unit,
  pricing: { resolution_prices: { '480p': price } },
})
const video = {
  data: [item('官方直连-seedance2.5', 0.4), item('HappyWan文图音按条', 6, 'request'), item('unknown', 5)],
}
const image = {
  data: [
    {
      id: 'GPT Image 2.5',
      currency: 'CNY',
      price_unit: 'request',
      external_api_price: 0.07,
      pricing: { text: { '1k': 0.02 }, reference: { '1k': 0.02 } },
    },
  ],
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
describe('BOPBOP procurement quotes', () => {
  it('does not confuse a missing rate with zero or apply an incorrect unit', () => {
    const a = mergeQuotes(video, image)
    expect(a.pending).toEqual(['unknown'])
    expect(a.prices['gpt-image-2.5'].image).toBe(0.02)
    expect(a.warnings.join()).toContain('sunburst')
    const b = mergeQuotes({ data: [item('seedance2.5', 0), item('HappyWan文图音按条', 1)] }, image, a)
    expect(b.prices['seedance2.5']['480p']).toBe(0)
    expect(b.prices['happywan-fixed-nv']['480p']).toBe(6)
    expect(a.prices['seedance2.5']['480p']).toBe(0.4)
    expect(() => mergeQuotes({ data: [] }, image, a)).toThrow()
  })
  it('separates retail, frozen rates and live cost, keeps last good data and isolates key changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bop-test-'))
    try {
      let key = 'fixture-a'
      vi.spyOn(service, 'resolveEffectiveServiceConfigPath').mockReturnValue(join(dir, 'services.json'))
      vi.spyOn(service, 'getServiceLlmConfig').mockImplementation(() => ({
        providers: [{ id: 'bopbop', name: 'test', apiKey: key }],
      }))
      const fetcher = vi.fn(async (url: string) => Response.json(url.endsWith('video') ? video : image))
      vi.stubGlobal('fetch', fetcher)
      await syncBop()
      await syncBop()
      expect(fetcher).toHaveBeenCalledTimes(2)
      const model = 'bopbop::seedance2.5'
      expect(calcUpstreamImage('bopbop::gpt-image-2.5', 1)).toBeCloseTo(0.02)
      expect(calcImage('bopbop::gpt-image-2.5', 1)).toBeCloseTo(0.03)
      expect(calcUpstreamVideo(model, '480p', 1, { duration: 10 })).toBeCloseTo(4)
      expect(calcVideo(model, '480p', 1, { duration: 10 })).toBeCloseTo(3.1)
      expect(
        calcUpstreamVideo(model, '480p', 1, {
          duration: 10,
          __pricingSnapshot: { runtimeModelKey: model, upstreamUnitOverride: { bopRates: { '480p': 0.22 } } },
        }),
      ).toBeCloseTo(2.2)
      expect(calcUpstreamVideo('bopbop::happywan-fixed-nv', '480p', 1, { duration: 30 })).toBeCloseTo(6)
      fetcher.mockRejectedValue(new Error('secret'))
      await syncBop(true)
      expect(bopReport()?.error).toBeTruthy()
      expect(JSON.stringify(bopReport())).not.toContain('secret')
      expect(calcUpstreamImage('bopbop::gpt-image-2.5', 1)).toBeCloseTo(0.02)
      key = 'fixture-b'
      expect(bopReport()).toBeNull()
      expect(calcUpstreamImage('bopbop::gpt-image-2.5', 1)).toBeCloseTo(0.03)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
describe('reference media checks', () => {
  const validate = (seconds: number, key = 'bopbop::seedance2.5') =>
    checkMedia(mediaRules(key), [{ type: 'video', durationSeconds: seconds }], 'ok')
  it('explains the 1.625 second rejection and keeps unknown durations and other models available', () => {
    expect(validate(1.625)[0]).toContain('参考视频 1 时长 1.625 秒')
    for (const n of [0, 1.8, 30.2]) expect(validate(n)).toEqual([])
    expect(validate(30.3)).toHaveLength(1)
    expect(validate(1.625, 'bytestream::Happywan')).toEqual([])
  })
  it('checks dimensions, audio, counts and prompt', () => {
    const r = mediaRules('bopbop::seedance2.5-flash')
    expect(
      checkMedia(
        r,
        [
          { type: 'image', metadata: { width: 299, height: 400 } },
          { type: 'audio', durationSeconds: 31 },
        ],
        'x'.repeat(10001),
      ),
    ).toHaveLength(3)
    expect(
      checkMedia(mediaRules('bopbop::seedance2.0'), Array(13).fill({ type: 'audio', durationSeconds: 2 }), ''),
    ).toHaveLength(2)
  })
  it('keeps actionable detail without leaking links or task ids', () => {
    const text = generationFailure(
      'generation_failed: 参考视频太短 https://bopbop.tv/a?token=123 task_abcdefghijk',
      true,
    )
    expect(text).toContain('参考视频太短')
    expect(text).not.toMatch(/https|123|task_/)
  })
})
