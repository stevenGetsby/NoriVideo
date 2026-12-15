import catalog from '../../../../standards/pricing/bopbop.pricing.json'

export type Quotes = Record<string, Record<string, number>>
export type Report = {
  attempted: string
  synced?: string
  error?: string
  warnings: string[]
  pending: string[]
  changes: string[]
  prices: Quotes
}
const aliases = new Map([
  ['happywan全能', 'happywan'],
  ['happywan文图音', 'happywan-nv'],
  ['happywan文图音按条', 'happywan-fixed-nv'],
  ['gpt image 2.5', 'gpt-image-2.5'],
])
function canonical(id: string) {
  const name = id
    .trim()
    .toLowerCase()
    .replace(/^官方直连-(?=seedance)/, '')
  return aliases.get(name) ?? name
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}
function valid(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10000
}
// The image calculator currently supports a flat tariff. Never substitute the
// default quote for a differentiated reference, size or output tariff.
function imageAmount(row: Record<string, unknown>) {
  const price = object(row.pricing)
  const amounts = [...Object.values(object(price.text)), ...Object.values(object(price.reference))]
  if (
    Object.keys(object(price.text_size_overrides)).length ||
    Object.keys(object(price.reference_size_overrides)).length
  )
    return
  if (row.reference_image_price && row.reference_image_price !== row.external_api_price) return
  if (!amounts.length) return row.external_api_price
  if (amounts.every((x) => x === amounts[0])) return amounts[0]
}
export function mergeQuotes(
  video: unknown,
  image: unknown,
  previous?: Report,
  now = new Date().toISOString(),
): Report {
  const report: Report = {
    attempted: now,
    synced: now,
    prices: { ...previous?.prices },
    warnings: [],
    pending: [],
    changes: previous?.changes.slice() || [],
  }
  let accepted = 0
  for (const [type, response] of [
    ['video', video],
    ['image', image],
  ] as const) {
    const rows = object(response).data
    if (!Array.isArray(rows) || !rows.length) throw Error('missing catalog')
    const items = rows.map(object).filter((m) => typeof m.id === 'string')
    const known = catalog.filter((m) => m.apiType === type)
    for (const item of items) {
      const id = String(item.id)
      if (!known.some((m) => m.modelId === canonical(id))) report.pending.push(id.slice(0, 80))
    }
    for (const model of known) {
      const id = model.modelId
      const matches = items.filter((m) => canonical(String(m.id)) === id)
      const row = matches[0]
      const perRequest = model.pricing.unit === 'request'
      const unit = type === 'image' || perRequest ? 'request' : 'second'
      if (matches.length !== 1 || row.currency !== 'CNY' || row.price_unit !== unit) {
        report.warnings.push(`${id} · ${!matches.length ? '未返回，可能下架' : '重复报价或币种、单位异常'}`)
        continue
      }
      const prices = { ...report.prices[id] }
      const tiers = model.pricing.tiers || [{ when: { resolution: 'image' }, amount: model.pricing.flatAmount! }]
      const factor = unit === 'second' ? 5 : 1
      const label = type === 'image' ? '张' : perRequest ? '条' : '秒'
      for (const tier of tiers) {
        const key = tier.when.resolution
        const amount = type === 'image' ? imageAmount(row) : object(object(row.pricing).resolution_prices)[key]
        if (!valid(amount)) {
          report.warnings.push(`${id} ${key} · 缺价或规格变化`)
          continue
        }
        const before = prices[key] ?? tier.amount / factor
        if (Math.abs(before - amount) > 1e-8)
          report.changes.unshift(`${now} · ${id} ${key} · ¥${+before.toFixed(8)} → ¥${amount}/${label}`)
        prices[key] = amount
        accepted++
      }
      if (Object.keys(prices).length) report.prices[id] = prices
    }
  }
  if (!accepted) throw Error('no usable quotes')
  report.changes = report.changes.slice(0, 100)
  return report
}
