import { toPlayableVideoUrl } from './image-url'

const pendingRestores = new WeakMap<HTMLVideoElement, () => void>()

/** Try the same public object through the Range proxy once if the redirected stream fails. */
export function retryVideoProxy(video: HTMLVideoElement): boolean {
  const src = video.getAttribute('src')
  if (!src) return false
  const playback = src.startsWith('/api/storage/sign?')
    && new URLSearchParams(src.slice(src.indexOf('?') + 1)).get('playback') === '1'
  if (!playback && !/^\/m\/m_[\w-]+(?:[?#]|$)/.test(src)) return false
  const proxy = toPlayableVideoUrl(src, { sameOrigin: true })
  if (!proxy || proxy === src) return false
  pendingRestores.get(video)?.()
  const resume = !video.paused || video.autoplay || video.preload === 'none'
  const position = video.currentTime
  video.src = proxy
  if (Number.isFinite(position) && position > 0) {
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', restore)
      video.removeEventListener('error', cleanup)
      if (pendingRestores.get(video) === cleanup) pendingRestores.delete(video)
    }
    const restore = () => {
      cleanup()
      if (video.getAttribute('src') !== proxy) return
      try {
        video.currentTime = position
      } catch {
        // Ignore transient seek errors if metadata became unavailable.
      }
    }
    pendingRestores.set(video, cleanup)
    video.addEventListener('loadedmetadata', restore, { once: true })
    video.addEventListener('error', cleanup, { once: true })
  }
  if (resume) void video.play().catch(() => {})
  return true
}
