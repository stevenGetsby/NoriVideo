import { sanitizePublicError } from './sanitize-public-error'

export function generationFailure(value: string, raw = false) {
  const text = sanitizePublicError(value)
    .replace(/https?:\/\/[^\s<>"']+/gi, '[已隐藏素材地址]')
    .replace(
      /\b(?:task_[\w-]{8,}|(?:request[_ -]?id|x-request-id|api[_ -]?key|token|authorization)["']?\s*[:=]\s*["']?[\w.\/-]+)/gi,
      '[已隐藏内部标识]',
    )
    .replace(/\b(?:channel|渠道)\s*[:=#]\s*\d+/gi, '[已隐藏通道]')
  if (raw) return text
  if (/单个视频时长.*1\.8.*30\.2/.test(text))
    return '单个视频须在 1.8–30.2 秒之间。请检查参考视频，过短时延长至至少 2 秒，过长时裁剪到 30 秒以内。'
  if (/VIDEO_PROMPT_TOO_LONG/i.test(text)) return '提示词过长，请精简到 10,000 字符以内。'
  return text.replace(/^generation_failed:\s*/i, '') || '生成失败，请检查输入素材。'
}
