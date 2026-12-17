import { safeDiagnostic } from './provider-failure'

export function specificFailure(asset?: string | null, task?: string | null) {
  const generic = /^(?:generation_failed[:：]?\s*)?(?:生成失败|任务失败|generation failed|failed)(?:，请稍后重试)?[。.!]?$/i
  return task && (!asset || generic.test(asset.trim())) ? task : asset || task || '生成失败'
}

export function generationFailure(value: string, raw = false) {
  if (/Lock wait timeout exceeded|MysqlError.*1205/i.test(value)) return '数据写入等待超时（1205），请先刷新确认任务状态，避免重复提交。'
  if (/Invalid `prisma\.|ConnectorError\(/i.test(value)) return '保存任务状态失败，请刷新核对任务记录。'
  const text = safeDiagnostic(value)
    .replace(/https?:\/\/[^\s<>"']+/gi, '[已隐藏素材地址]')
    .replace(
      /\b(?:task_[\w-]{8,}|(?:request[_ -]?id|x-request-id|api[_ -]?key|token|authorization)["']?\s*[:=]\s*["']?[\w.\/-]+)/gi,
      '[已隐藏内部标识]',
    )
    .replace(/\b(?:channel|渠道)\s*[:=#]\s*\d+/gi, '[已隐藏通道]')
  if (raw) return text
  const poll = text.match(/External task polling timeout \((\d+)s\)/i)
  if (poll) return `等待上游返回结果已超过 ${poll[1]} 秒。请先查询原任务，避免重复提交。`
  if (/VIDEO_DOWNLOAD_TIMEOUT/.test(text)) return '已获取视频地址，但下载视频超过 180 秒。请先核对原任务，无需重新生成。'
  if (/HTTP_ERROR\(502\)|HTTP 502/i.test(text)) return `上游网关异常（502）。${text}`
  if (/^(?:generation_failed:\s*)?生成失败[。.]?$/.test(text)) return '上游返回生成失败，未提供具体原因。请保留任务编号以便查询。'
  if (/单个视频时长.*1\.8.*30\.2/.test(text))
    return '单个视频须在 1.8–30.2 秒之间。请检查参考视频，过短时延长至至少 2 秒，过长时裁剪到 30 秒以内。'
  if (/VIDEO_PROMPT_TOO_LONG/i.test(text)) return '提示词过长，请精简到 10,000 字符以内。'
  return text.replace(/^generation_failed:\s*/i, '') || '生成失败，请检查输入素材。'
}
