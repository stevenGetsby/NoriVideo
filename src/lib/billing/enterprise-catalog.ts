import { getServiceLlmConfig } from '@/lib/service-config'
import { parseModelKeyStrict, type CapabilityValue } from '@/lib/model-config-contract'
import { findBuiltinCapabilities } from '@/lib/model-capabilities/catalog'
import { findBuiltinPricingCatalogEntry } from '@/lib/model-pricing/catalog'
import { enterpriseProcurement, resolveBuiltinPricing } from '@/lib/model-pricing/lookup'
import { isSeedance2TokenPricedModel } from './cost'
import { rateKey } from './enterprise-context'
import type { Rate } from './enterprise-plan'

export function enterpriseCatalog() {
  const rates = new Map<string, Rate>(),
    unavailable: string[] = []
  for (const route of getServiceLlmConfig()?.catalogRoutes || []) {
    if (!route.enabled) continue
    const { key: model, displayName: label } = route
    const target = parseModelKeyStrict(route.targetModelKey)
    if (!target) {
      unavailable.push(label)
      continue
    }
    const { provider, modelId } = target
    const apiType = route.type === 'llm' ? 'text' : route.type === 'audio' ? 'voice' : route.type
    const entry = findBuiltinPricingCatalogEntry(apiType, provider, modelId)
    const video = apiType === 'video' ? findBuiltinCapabilities('video', provider, modelId)?.video : null
    const token = apiType === 'video' && isSeedance2TokenPricedModel(model)
    const durations = video?.durationOptions ?? []
    const seconds = durations.length
      ? Math.min(...durations) <= 5 && Math.max(...durations) >= 5
        ? 5
        : Math.min(...durations)
      : 0
    const tiers: Record<string, CapabilityValue>[] = entry?.pricing.tiers?.map((t) => t.when) ?? [{}]
    const selections: Record<string, CapabilityValue>[] =
      apiType === 'text'
        ? [{ tokenType: 'input' }, { tokenType: 'output' }]
        : token
          ? (video?.resolutionOptions?.length ? video.resolutionOptions : ['720p']).flatMap((resolution) =>
              [true, false].map((containsVideoInput) => ({ resolution, containsVideoInput })),
            )
          : tiers
    const before = rates.size
    for (const selection of selections) {
      const input = { model, apiType, selections: selection, requireTokenPricing: token } as const
      const base = resolveBuiltinPricing(input)
      if (base.status !== 'resolved' || base.amount <= 0) continue
      const key = rateKey(model, base.entry, selection, token)
      const unit =
        apiType === 'image'
          ? '张'
          : apiType === 'voice'
            ? '秒'
            : token || apiType === 'text'
              ? '百万 Token'
              : base.entry.pricing.unit === 'request' || selection.duration || !seconds
                ? '条'
                : `${seconds} 秒`
      const spec =
        Object.entries(selection)
          .map(([k, v]) =>
            k === 'tokenType'
              ? v === 'input'
                ? '输入'
                : '输出'
              : k === 'containsVideoInput'
                ? v
                  ? '有参考视频'
                  : '无参考视频'
                : k === 'duration'
                  ? `${v} 秒`
                  : k === 'resolution'
                    ? String(v)
                    : `${k}=${v}`,
          )
          .join(' · ') || '默认'
      rates.set(key, { key, model, label, spec, unit, retail: base.amount, cost: enterpriseProcurement(input) })
    }
    if (before === rates.size) unavailable.push(label)
  }
  return { rates: [...rates.values()], unavailable }
}
