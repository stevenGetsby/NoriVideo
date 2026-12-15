import { sanitizePublicError } from '@/lib/errors/sanitize-public-error'

export function workflowErrorText(text: string, names: Record<string, string> = {}) {
  const safe = sanitizePublicError(text)
    .replace(/\s*\(request id:\s*[^)]*\)/gi, '')
    .replace(/The model service is temporarily unavailable\. Please try again later\.?/gi, '模型服务暂时不可用，请稍后重试')
  return safe.replace(/\bteam::[\w-]+/gi, key => names[key]?.trim() || '所选团队模型')
}
