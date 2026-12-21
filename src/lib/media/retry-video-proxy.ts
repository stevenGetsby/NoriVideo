import { toPlayableVideoUrl } from './image-url'

/** Try the same public object through the Range proxy once if the redirected stream fails. */
export function retryVideoProxy(video: HTMLVideoElement): boolean {
  const src = video.getAttribute('src')
  if (!src) return false
  const playback = src.startsWith('/api/storage/sign?')
    && new URLSearchParams(src.slice(src.indexOf('?') + 1)).get('playback') === '1'
  if (!playback && !/^\/m\/m_[\w-]+(?:[?#]|$)/.test(src)) return false
  const proxy = toPlayableVideoUrl(src, { sameOrigin: true })
  if (!proxy || proxy === src) return false
  const resume = !video.paused || video.autoplay || video.preload === 'none'
  const position = video.currentTime
  video.src = proxy
  if (position > 0) video.currentTime = position
  if (resume) void video.play().catch(() => {})
  return true
}
