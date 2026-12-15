export function mediaRules(key: string) {
  const id = key.toLowerCase()
  if (/^bopbop::seedance2\.5(-flash)?$/.test(id))
    return { videoMin: 1.8, videoMax: 30.2, audioMax: 30, pixels: [300, 6000], promptLimit: 10000 }
  if (/^bopbop::seedance2\.0(-fast|-mini)?$/.test(id))
    return { totalLimit: 12, audioTotal: 15.2, promptLimit: 10000 }
  if (/^bopbop::happywan(-nv|-fixed-nv)?$/.test(id)) return { promptLimit: 10000 }
  return null
}
export type MediaRules = ReturnType<typeof mediaRules>
type Ref = { type: string; title?: string | null; durationSeconds?: number | null; metadata?: unknown }
export function checkMedia(rules: MediaRules, refs: readonly Ref[], prompt: string) {
  if (!rules) return []
  const errors: string[] = []
  const count: Record<string, number> = { image: 0, audio: 0, video: 0 }
  let total = 0
  for (const item of refs) {
    const type = item.type
    const index = ++count[type]
    const name = `参考${type === 'video' ? '视频' : type === 'audio' ? '音频' : '图片'} ${index}${item.title ? `「${item.title.slice(0, 40)}」` : ''}`
    const meta = item.metadata as Record<string, unknown> | undefined
    if (type === 'image' && rules.pixels) {
      const w = Number(meta?.width),
        h = Number(meta?.height),
        [min, max] = rules.pixels
      if ([w, h].some((n) => Number.isFinite(n) && n > 0 && (n < min || n > max)))
        errors.push(`${name} 为 ${w || '?'} × ${h || '?'} 像素，宽高均须在 ${min}–${max} 像素之间，请调整尺寸。`)
    }
    const seconds = item.durationSeconds
    if (!seconds || !Number.isFinite(seconds) || seconds < 0) continue
    if (
      type === 'video' &&
      rules.videoMin &&
      rules.videoMax &&
      (seconds < rules.videoMin || seconds > rules.videoMax)
    ) {
      errors.push(
        `${name} 时长 ${seconds} 秒，允许 ${rules.videoMin}–${rules.videoMax} 秒。请${seconds < rules.videoMin ? '延长至至少 2 秒' : '裁剪到 30 秒以内'}，或移除此参考。`,
      )
    }
    if (type === 'audio') {
      total += seconds
      if (rules.audioMax && seconds > rules.audioMax)
        errors.push(`${name} 时长 ${seconds} 秒，请裁剪到 ${rules.audioMax} 秒以内。`)
    }
  }
  if (rules.audioTotal && total > rules.audioTotal + 1e-6)
    errors.push(`参考音频合计 ${+total.toFixed(3)} 秒，最多 ${rules.audioTotal} 秒，请缩短或移除音频。`)
  if (rules.totalLimit && refs.length > rules.totalLimit)
    errors.push(
      `参考素材共 ${refs.length} 个，最多 ${rules.totalLimit} 个，请移除 ${refs.length - rules.totalLimit} 个。`,
    )
  const n = prompt.trim().length
  if (n > rules.promptLimit)
    errors.push(`提示词共 ${n} 字符，最多 ${rules.promptLimit} 字符，请精简 ${n - rules.promptLimit} 字符。`)
  return errors
}
