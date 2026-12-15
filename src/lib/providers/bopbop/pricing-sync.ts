import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { logWarn } from '@/lib/logging/core'
import { getServiceLlmConfig, resolveEffectiveServiceConfigPath } from '@/lib/service-config'
import { mergeQuotes, type Report } from './quotes'

function settings() {
  const p = getServiceLlmConfig()?.providers?.find((x) => x.id === 'bopbop')
  const key = p?.apiKey?.trim()
  if (!key || (p?.baseUrl || 'https://bopbop.tv').replace(/\/+$/, '').replace(/\/v1$/, '') !== 'https://bopbop.tv')
    return null
  const tag = createHash('sha256').update(key).digest('hex').slice(0, 24)
  return { key, file: path.join(path.dirname(resolveEffectiveServiceConfigPath()), `bopbop-pricing-${tag}.json`) }
}
function read(file: string): Report | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
export function bopReport() {
  const s = settings()
  return s ? read(s.file) : null
}
export function bopPrices(id: string) {
  return bopReport()?.prices?.[id]
}

export async function bopGet(pathname: string, key = settings()?.key) {
  if (!key) throw Error('未配置官方地址或令牌')
  const res = await fetch(`https://bopbop.tv/v1/${pathname}`, {
    headers: { Authorization: `Bearer ${key}` },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw Error(`HTTP ${res.status}`)
  return { data: await res.json(), requestId: res.headers.get('x-request-id') }
}

// The two web processes share the data directory. Scope snapshots and locks to
// the configured key so a rotated credential never inherits another tariff.
export async function syncBop(force = false) {
  const s = settings()
  if (!s) return null
  const lock = s.file + '.lock'
  try {
    if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 90000) fs.unlinkSync(lock)
    fs.writeFileSync(lock, '', { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw Error('同步进行中')
    throw e
  }
  try {
    const old = read(s.file)
    if (!force && old && Date.now() - Date.parse(old.attempted) < (old.error ? 15 * 60000 : 6 * 3600000))
      return old
    let next: Report
    try {
      const [v, i] = await Promise.all(['video', 'image'].map((t) => bopGet('models?type=' + t, s.key)))
      next = mergeQuotes(v.data, i.data, old ?? undefined)
    } catch (e) {
      next = {
        prices: {},
        changes: [],
        warnings: [],
        pending: [],
        ...old,
        attempted: new Date().toISOString(),
        error: e instanceof Error && /^HTTP \d+$/.test(e.message) ? e.message : '请求超时或报价格式异常',
      }
    }
    if (settings()?.file !== s.file) return null
    const tmp = s.file + '.' + randomUUID()
    fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 })
    fs.renameSync(tmp, s.file)
    return next
  } finally {
    fs.rmSync(lock, { force: true })
  }
}
export function refreshBop() {
  void syncBop().catch(() => logWarn('[pricing] BOPBOP 同步未完成，请检查同步状态'))
}
