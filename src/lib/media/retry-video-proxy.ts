import { toPlayableVideoUrl } from './image-url'

/** Try the same public object through the Range proxy once if the redirected stream fails. */
export function retryVideoProxy(video: HTMLVideoElement): boolean {
  const src = video.getAttribute('src')
  if (!src || !/^\/m\/m_[\w-]+(?:[?#]|$)/.test(src)) return false
  const proxy = toPlayableVideoUrl(src, { sameOrigin: true })
  if (!proxy || proxy === src) return false
  const resume = !video.paused || video.autoplay
  video.src = proxy
  if (resume) void video.play().catch(() => {})
  return true
}
