export const modes = {
  retail: '标准销售价',
  cost: '成本价',
  plus: '成本加成',
  discount: '销售价折扣',
  fixed: '独立协议价',
} as const
export type Mode = keyof typeof modes
export type Rule = { mode: Mode; value?: number }
export type Plan = { base: Rule; overrides: Record<string, Rule> }
export type Assignment = { template: string; plan: Plan; local: Record<string, Rule> }
export type Template = { name: string; plan: Plan; disabled: boolean }
export type Rate = {
  key: string
  model: string
  label: string
  spec: string
  unit: string
  retail: number
  cost: number | null
}
export const standard = (): Plan => ({ base: { mode: 'retail' }, overrides: {} })
export function effective(a: Assignment): Plan {
  return { base: a.plan.base, overrides: { ...a.plan.overrides, ...a.local } }
}
export function chooseRule(plan: Plan, model: string, key: string) {
  return plan.overrides[key] ?? plan.overrides[model] ?? plan.base
}
export function price(rule: Rule, retail: number, cost: number | null): number | null {
  const v = rule.value ?? 0
  const n =
    rule.mode === 'fixed'
      ? v
      : rule.mode === 'retail'
        ? retail
        : rule.mode === 'discount'
          ? (retail * v) / 10
          : cost === null
            ? NaN
            : cost * (rule.mode === 'plus' ? 1 + v / 100 : 1)
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(8)) : null
}
export function preview(plan: Plan, row: Rate) {
  return price(chooseRule(plan, row.model, row.key), row.retail, row.cost)
}
export function ruleText(rule: Rule) {
  return rule.mode === 'fixed'
    ? `¥${rule.value}`
    : rule.mode === 'plus'
      ? `成本 +${rule.value}%`
      : rule.mode === 'discount'
        ? `销售价 ${rule.value} 折`
        : modes[rule.mode]
}
