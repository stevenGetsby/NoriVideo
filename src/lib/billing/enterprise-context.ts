import { AsyncLocalStorage } from 'node:async_hooks'
import type { BuiltinPricingCatalogEntry } from '@/lib/model-pricing/catalog'
import type { CapabilityValue } from '@/lib/model-config-contract'
import { chooseRule, price, type Plan } from './enterprise-plan'

// Request-local server state only. Client metadata can never supply rates or a discount.
export const enterpriseRates = new AsyncLocalStorage<Plan | null>()
export function rateKey(
  model: string,
  entry: BuiltinPricingCatalogEntry,
  selection: Record<string, CapabilityValue>,
  requireTokenPricing?: boolean,
) {
  const tier = entry.pricing.tiers?.find((t) =>
    Object.entries(t.when).every(([k, v]) =>
      k === 'resolution' ? String(v).toLowerCase() === String(selection[k]).toLowerCase() : v === selection[k],
    ),
  )
  const tokenVideo =
    entry.apiType === 'video' &&
    (Boolean(requireTokenPricing) || Boolean(entry.pricing.tiers?.some((t) => 'containsVideoInput' in t.when)))
  const tierFields: Record<string, CapabilityValue> = tier?.when ? { ...tier.when } : {}
  if (entry.apiType === 'video' && typeof tierFields.resolution === 'string') {
    tierFields.resolution = tierFields.resolution.toLowerCase()
  }
  const fields = {
    ...tierFields,
    ...(entry.apiType === 'text' ? { tokenType: selection.tokenType } : {}),
    ...(tokenVideo && selection.resolution
      ? { resolution: String(selection.resolution).toLowerCase() }
      : {}),
    ...(tokenVideo && typeof selection.containsVideoInput === 'boolean'
      ? { containsVideoInput: selection.containsVideoInput }
      : {}),
  }
  return JSON.stringify([
    model,
    entry.apiType,
    entry.provider,
    entry.modelId,
    entry.pricing.unit,
    Object.entries(fields).sort(([a], [b]) => a.localeCompare(b, 'en')),
  ])
}
export function assignedPrice(
  plan: Plan,
  model: string,
  entry: BuiltinPricingCatalogEntry,
  selection: Record<string, CapabilityValue>,
  retail: number,
  procurement: () => number | null,
  requireTokenPricing?: boolean,
) {
  const rule = chooseRule(plan, model, rateKey(model, entry, selection, requireTokenPricing))
  if (rule.mode === 'retail') return retail
  const amount = price(rule, retail, rule.mode === 'cost' || rule.mode === 'plus' ? procurement() : null)
  if (amount === null || amount <= 0) throw new Error('当前规格缺少有效协议价或采购报价，请联系管理员。')
  return amount
}
