'use client'
import { useState } from 'react'
import { VIDEO_UNDERSTANDING_MODEL_OPTIONS } from '@/lib/batch-workflow/types'
import { defaultGroups, supportsSlot } from '@/lib/platform-services/module-defaults'
import type { ServiceConfig } from './platform-admin-services'

export function ModuleDefaultsPanel({
  config,
  markConfig,
}: {
  config: ServiceConfig
  markConfig: (update: (c: ServiceConfig) => ServiceConfig) => void
}) {
  const [active, setActive] = useState<string>('workflow')
  const group = defaultGroups.find((g) => g.id === active) ?? defaultGroups[0]
  const routes = (config.catalogRoutes ?? [])
    .filter((r) => r.enabled && r.targetModelKey)
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const saved = config.moduleDefaults ?? {}
  function change(slot: string, key: string) {
    markConfig((current) => {
      const moduleDefaults = { ...current.moduleDefaults }
      if (key) moduleDefaults[slot] = key
      else delete moduleDefaults[slot]
      return { ...current, moduleDefaults }
    })
  }
  return (
    <section className="nori-admin-panel" aria-labelledby="module-default-title">
      <div className="nori-admin-panel-head">
        <div>
          <h2 id="module-default-title">模块默认模型</h2>
          <p>选择各模块首次使用的模型，完成后点击页面顶部保存。账号无权使用时沿用原有选择规则。</p>
        </div>
      </div>
      <div className="nori-admin-panel-body">
        <div className="flex flex-wrap gap-2" role="group" aria-label="选择业务模块">
          {defaultGroups.map((g) => {
            const n = g.fields.filter(([field]) => saved[`${g.id}.${field}`]).length
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={active === g.id}
                className={`fos-btn ${active === g.id ? 'fos-btn-primary' : 'fos-btn-ghost'}`}
                onClick={() => setActive(g.id)}
              >
                {g.title}
                {n ? ` · ${n}` : ''}
              </button>
            )
          })}
        </div>
        <p className="my-3 text-[13px] text-[var(--fos-text-3)]">{group.hint}</p>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {group.fields.map(([field, label, type]) => {
            const slot = `${group.id}.${field}`,
              value = saved[slot] ?? ''
            const choices =
              type === 'vision'
                ? VIDEO_UNDERSTANDING_MODEL_OPTIONS.map((o) => ({ key: o.id, name: o.label }))
                : routes
                    .filter((r) => r.type === type && supportsSlot(slot, r))
                    .map((r) => ({ key: r.key, name: r.displayName }))
            const stale = !!value && !choices.some((o) => o.key === value)
            return (
              <label key={slot} className="block min-w-0 text-[13px]">
                <span className="mb-2 block font-semibold">{label}</span>
                <select
                  className="fos-input w-full min-w-0"
                  value={value}
                  aria-label={`${group.title} ${label}`}
                  onChange={(e) => change(slot, e.target.value)}
                >
                  <option value="">沿用原有规则</option>
                  {stale && (
                    <option disabled value={value}>
                      模型已下架，保存后恢复原有规则
                    </option>
                  )}
                  {choices.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.name}
                      {choices.some((p) => p.key !== o.key && p.name === o.name) ? ` · ${o.key}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )
          })}
        </div>
      </div>
    </section>
  )
}
