import { describe, it, expect, vi } from 'vitest'
import {
  effective,
  preview,
  price,
  standard,
  type Rate,
  type Assignment,
  type Rule,
} from '@/lib/billing/enterprise-plan'
import { enterpriseRates, assignedPrice, rateKey } from '@/lib/billing/enterprise-context'
import { checkPrices } from '@/lib/billing/enterprise-admin'
import { calcText, calcUpstreamText, calcImage } from '@/lib/billing/cost'
import { customerPrice, frozenPrice } from '@/lib/billing/enterprise-store'
import { isInternalBillingViewer } from '@/lib/billing/internal-viewer'
const mocks = vi.hoisted(() => ({ user: vi.fn(), audit: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findMany: mocks.user }, opsAuditLog: { findFirst: mocks.audit } },
}))
const model = 'nori::demo'
const entry = {
  provider: 'sample',
  modelId: 'v',
  apiType: 'video',
  pricing: { mode: 'capability', tiers: [{ when: { resolution: '720p' }, amount: 1 }] },
} as const
const video = { ...entry, pricing: { ...entry.pricing, tiers: [...entry.pricing.tiers] } }
const key = rateKey(model, video, { resolution: '720p' })
const row: Rate = { model, key, retail: 1.4, cost: 1, label: 'Video', unit: '5 秒', spec: '720p' }
const assignment: Assignment = {
  plan: { base: { mode: 'plus', value: 15 }, overrides: { [model]: { mode: 'cost' } } },
  local: { [key]: { mode: 'fixed', value: 0.9 } },
  template: 'a',
}
describe('enterprise pricing', () => {
  it.each<[Rule, number]>([
    [{ mode: 'retail' }, 1.4],
    [{ mode: 'discount', value: 8 }, 1.12],
    [{ mode: 'plus', value: 15 }, 1.15],
    [{ mode: 'cost' }, 1],
    [{ mode: 'fixed', value: 1.08 }, 1.08],
  ])('quotes %j', (rule, n) => expect(price(rule, 1.4, 1)).toBe(n))
  it('matches exact tier ahead of model, then default', () => {
    const p = effective(assignment)
    expect(preview(p, row)).toBe(0.9)
    expect(preview(p, { ...row, key: 'other' })).toBe(1)
    expect(preview(p, { ...row, key: 'other', model: 'other' })).toBe(1.15)
  })
  it('rejects a new rate unit or provider for an obsolete agreement', () => {
    expect(rateKey(model, { ...video, provider: 'other' }, { resolution: '720p' })).not.toBe(key)
    expect(
      rateKey(model, { ...video, pricing: { ...video.pricing, unit: 'request' } }, { resolution: '720p' }),
    ).not.toBe(key)
    expect(() => checkPrices(assignment, [{ ...row, key: 'other' }], true)).toThrow()
  })
  it('requires explicit confirmation below cost and an exact unit', () => {
    expect(() => checkPrices(assignment, [row], false)).toThrow()
    expect(() => checkPrices(assignment, [row], true)).not.toThrow()
    expect(() =>
      checkPrices({ ...assignment, local: { [model]: { mode: 'fixed', value: 4 } } }, [row], true),
    ).toThrow()
  })
  it('rejects missing procurement in cost mode', () => {
    expect(() => assignedPrice(assignment.plan, model, video, {}, 1, () => null)).toThrow()
    expect(price({ mode: 'cost' }, 1, null)).toBeNull()
  })
  it('keeps simultaneous requests separate and leaves procurement unchanged', async () => {
    const text = 'openlux::gemini-3.6-flash'
    const normal = calcText(text, 1000000, 1000000),
      cost = calcUpstreamText(text, 1000000, 1000000)
    const values = await Promise.all(
      [5, 8, 10].map((value) =>
        enterpriseRates.run({ base: { mode: 'discount', value }, overrides: {} }, async () => {
          await Promise.resolve()
          expect(calcUpstreamText(text, 1000000, 1000000)).toBe(cost)
          return calcText(text, 1000000, 1000000)
        }),
      ),
    )
    values.forEach((n, i) => expect(n).toBeCloseTo(normal * [0.5, 0.8, 1][i], 6))
    expect(calcText(text, 1000000, 1000000)).toBe(normal)
  })
  it('uses the frozen business key when the worker reports an upstream id', () => {
    const meta = {
      __pricingSnapshot: {
        runtimeModelKey: 'openlux::gpt-image-2-c',
        businessModelKey: model,
        pricingMode: 'multiplier',
        retailMultiplier: 2,
        upstreamUnitOverride: { flatCny: 0.1 },
      },
    }
    expect(enterpriseRates.run(assignment.plan, () => calcImage('openlux::gpt-image-2-c', 3, meta))).toBeCloseTo(0.3)
  })
  it('uses workspace identity, excludes self-serve, and never backfills old tasks', async () => {
    mocks.user.mockResolvedValueOnce([{ billingOrigin: 'self_serve', accountLayer: 'team_admin' }])
    expect(await customerPrice('u')).toBeNull()
    expect(await frozenPrice(undefined)).toBeNull()
    expect(mocks.audit).not.toHaveBeenCalled()
    mocks.user.mockResolvedValueOnce([
      { billingOrigin: 'b2b_managed', accountLayer: 'team_member', workspaceOwnerId: 'team' },
    ])
    mocks.audit.mockResolvedValueOnce({ id: 'v1', afterJson: assignment })
    expect((await customerPrice('u'))?.id).toBe('v1')
    expect(mocks.audit.mock.calls[0][0].where.targetId).toBe('team')
    mocks.audit.mockResolvedValueOnce({ id: 'v1', afterJson: assignment })
    expect((await frozenPrice('v1'))?.plan).toEqual(effective(assignment))
    await expect(frozenPrice('missing')).rejects.toThrow()
  })
  it('isolates customer billing from model debug permissions', () => {
    expect(isInternalBillingViewer({ user: { id: 'u', role: 'admin', billingOrigin: 'b2b_managed' } })).toBe(false)
    expect(isInternalBillingViewer({ user: { id: 's', role: 'super_admin' } })).toBe(true)
    expect(preview(standard(), row)).toBe(1.4)
  })
  it('keeps non-token video rateKey aligned with catalog when runtime passes containsVideoInput or extra resolution', () => {
    expect(rateKey(model, video, { resolution: '720P', containsVideoInput: true })).toBe(key)
    const flatVideo = {
      provider: 'sample',
      modelId: 'flat',
      apiType: 'video' as const,
      pricing: { mode: 'flat' as const, unit: 'second' as const, flatAmount: 0.5 },
    }
    expect(rateKey(model, flatVideo, { resolution: '720p', containsVideoInput: false })).toBe(
      rateKey(model, flatVideo, {}),
    )
    const tokenVideo = {
      provider: 'sample',
      modelId: 'seedance',
      apiType: 'video' as const,
      pricing: {
        mode: 'capability' as const,
        tiers: [
          { when: { containsVideoInput: false }, amount: 10 },
          { when: { containsVideoInput: true }, amount: 8 },
        ],
      },
    }
    expect(rateKey(model, tokenVideo, { resolution: '720p', containsVideoInput: true })).not.toBe(
      rateKey(model, tokenVideo, { resolution: '720p', containsVideoInput: false }),
    )
  })
  it('falls back to parentAccountId for legacy team_member rows without workspaceOwnerId', async () => {
    mocks.user.mockResolvedValueOnce([
      { billingOrigin: 'b2b_managed', accountLayer: 'team_member', workspaceOwnerId: null, parentAccountId: 'legacy_team' },
    ])
    mocks.audit.mockResolvedValueOnce({ id: 'v2', afterJson: assignment })
    expect((await customerPrice('legacy_member'))?.id).toBe('v2')
    expect(mocks.audit.mock.calls.at(-1)?.[0].where.targetId).toBe('legacy_team')
  })
  it('separates containsVideoInput keys when requireTokenPricing is true even if static tiers only declare resolution', () => {
    const seedanceFast = {
      provider: 'bytestream',
      modelId: 'doubao-seedance-2-0-fast',
      apiType: 'video' as const,
      pricing: {
        mode: 'capability' as const,
        tiers: [{ when: { resolution: '720p' }, amount: 30 }],
      },
    }
    const withVideoKey = rateKey('bytestream::doubao-seedance-2-0-fast', seedanceFast, { resolution: '720p', containsVideoInput: true }, true)
    const noVideoKey = rateKey('bytestream::doubao-seedance-2-0-fast', seedanceFast, { resolution: '720p', containsVideoInput: false }, true)
    expect(withVideoKey).not.toBe(noVideoKey)
    const plan = {
      base: { mode: 'retail' as const },
      overrides: {
        [withVideoKey]: { mode: 'fixed' as const, value: 18 },
        [noVideoKey]: { mode: 'fixed' as const, value: 24 },
      },
    }
    expect(assignedPrice(plan, 'bytestream::doubao-seedance-2-0-fast', seedanceFast, { resolution: '720p', containsVideoInput: true }, 30, () => 10, true)).toBe(18)
    expect(assignedPrice(plan, 'bytestream::doubao-seedance-2-0-fast', seedanceFast, { resolution: '720p', containsVideoInput: false }, 30, () => 10, true)).toBe(24)
    expect(rateKey('bytestream::doubao-seedance-2-0-fast', seedanceFast, { resolution: '720p', containsVideoInput: true })).toBe(
      rateKey('bytestream::doubao-seedance-2-0-fast', seedanceFast, { resolution: '720p', containsVideoInput: false }),
    )
  })
})
