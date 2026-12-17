import { sanitizePublicError } from './sanitize-public-error'

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
}

export function safeDiagnostic(value: string) {
  return sanitizePublicError(value)
    .replace(/https?:\/\/[^\s<>"']+/gi, '[已隐藏素材地址]')
    .replace(/\b(?:authorization|cookie|api[_-]?key|access[_-]?token|token|password|secret|signature)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^,;\n]+)/gi, '[已隐藏凭据]')
    .replace(/[\r\n\t]+/g, ' ').slice(0, 600)
}

// Only read error fields. Never serialize provider inputs, metadata or response bodies.
export function providerFailure(payload: unknown, fallback: string, headers?: Headers) {
  const root = object(payload)
  const error = object(root.error)
  const detail = object(error.detail ?? root.detail)
  const code = text(error.code) || text(detail.error_code) || text(detail.code) || text(root.error_code) || text(root.code) || text(error.type)
  const parts = [error.message, root.error_message, root.error, root.message, error.detail, root.detail, detail.message, detail.reason, error.reason, root.reason, root.error_description]
  const messages = [...new Set(parts.map(text).filter(Boolean))]
  let result = messages.join(' · ') || code || fallback
  if (code && !result.includes(code)) result = `${code}: ${result}`
  const param = text(error.param ?? detail.param ?? root.param)
  if (param && !result.includes(param)) result += ` [param: ${param}]`
  const id = text(root.request_id ?? root.requestId ?? error.request_id ?? headers?.get('x-request-id'))
  if (/^[\w.-]{1,96}$/.test(id) && !result.includes(id)) result += ` [req: ${id}]`
  return safeDiagnostic(result)
}
