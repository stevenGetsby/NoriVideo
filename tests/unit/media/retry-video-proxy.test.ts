import { describe, expect, it, vi } from 'vitest'
import { retryVideoProxy } from '@/lib/media/retry-video-proxy'
import { toPlayableVideoUrl } from '@/lib/media/image-url'

type Listener = () => void

function createFakeVideo(initial: {
  src: string | null
  currentTime?: number
  paused?: boolean
  autoplay?: boolean
  preload?: string
  onSetCurrentTime?: (value: number) => void
}) {
  const listeners = new Map<string, Set<Listener>>()
  const onceOptions = new Map<string, AddEventListenerOptions | boolean | undefined>()
  let src = initial.src
  let currentTime = initial.currentTime ?? 0
  const setCurrentTime = vi.fn((value: number) => {
    initial.onSetCurrentTime?.(value)
    currentTime = value
  })
  const addEventListener = vi.fn((type: string, listener: Listener, options?: AddEventListenerOptions | boolean) => {
    let bucket = listeners.get(type)
    if (!bucket) {
      bucket = new Set()
      listeners.set(type, bucket)
    }
    bucket.add(listener)
    onceOptions.set(type, options)
  })
  const removeEventListener = vi.fn((type: string, listener: Listener) => {
    listeners.get(type)?.delete(listener)
  })
  const play = vi.fn(async () => {})

  const video = {
    paused: initial.paused ?? false,
    autoplay: initial.autoplay ?? false,
    preload: initial.preload ?? 'metadata',
    play,
    addEventListener,
    removeEventListener,
    getAttribute(name: string) {
      return name === 'src' ? src : null
    },
    get src() {
      return src ?? ''
    },
    set src(value: string) {
      src = value
    },
    get currentTime() {
      return currentTime
    },
    set currentTime(value: number) {
      setCurrentTime(value)
    },
    emit(type: string) {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listeners.get(type)?.delete(listener)
        listener()
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0
    },
  }

  return { video, setCurrentTime, addEventListener, removeEventListener, onceOptions, play }
}

describe('retryVideoProxy', () => {
  it('defers restoring currentTime until loadedmetadata fires', () => {
    const { video, setCurrentTime, addEventListener, onceOptions } = createFakeVideo({
      src: '/api/storage/sign?key=video%2Fclip.mp4&playback=1',
      currentTime: 12.5,
      paused: false,
    })

    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(true)
    expect(video.src).toBe('/api/storage/sign?key=video%2Fclip.mp4&playback=1&proxy=1')
    expect(setCurrentTime).not.toHaveBeenCalled()
    expect(addEventListener).toHaveBeenCalledWith('loadedmetadata', expect.any(Function), { once: true })
    expect(onceOptions.get('loadedmetadata')).toEqual({ once: true })
    expect(video.listenerCount('loadedmetadata')).toBe(1)
    expect(video.listenerCount('error')).toBe(1)

    // A duplicate retry while waiting must not cancel the pending restore.
    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(false)
    expect(video.listenerCount('loadedmetadata')).toBe(1)

    video.emit('loadedmetadata')
    expect(setCurrentTime).toHaveBeenCalledTimes(1)
    expect(setCurrentTime).toHaveBeenCalledWith(12.5)
    expect(video.currentTime).toBe(12.5)
    expect(video.listenerCount('loadedmetadata')).toBe(0)
    expect(video.listenerCount('error')).toBe(0)
  })

  it('does not register a loadedmetadata listener when position is 0', () => {
    const { video, addEventListener, setCurrentTime, play } = createFakeVideo({
      src: '/m/m_clip',
      currentTime: 0,
      paused: false,
    })

    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(true)
    expect(video.src).toBe('/m/m_clip?proxy=1')
    expect(addEventListener).not.toHaveBeenCalled()
    expect(setCurrentTime).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('cleans up the pending loadedmetadata listener if the proxy errors', () => {
    const { video, setCurrentTime } = createFakeVideo({
      src: '/m/m_clip',
      currentTime: 8.2,
    })

    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(true)
    expect(video.listenerCount('loadedmetadata')).toBe(1)
    expect(video.listenerCount('error')).toBe(1)

    video.emit('error')
    expect(video.listenerCount('loadedmetadata')).toBe(0)
    expect(video.listenerCount('error')).toBe(0)

    video.emit('loadedmetadata')
    expect(setCurrentTime).not.toHaveBeenCalled()
  })

  it('skips restoring stale position if src changed before loadedmetadata', () => {
    const { video, setCurrentTime } = createFakeVideo({
      src: '/m/m_first',
      currentTime: 19,
    })

    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(true)
    video.src = '/m/m_second'
    video.emit('loadedmetadata')

    expect(setCurrentTime).not.toHaveBeenCalled()
    expect(video.listenerCount('loadedmetadata')).toBe(0)
    expect(video.listenerCount('error')).toBe(0)
  })

  it('replaces the previous pending listener when retried on a new unproxied source', () => {
    const { video, setCurrentTime } = createFakeVideo({
      src: '/m/m_first',
      currentTime: 5,
    })

    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(true)
    expect(video.listenerCount('loadedmetadata')).toBe(1)

    video.src = '/m/m_second'
    video.currentTime = 14
    setCurrentTime.mockClear()

    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(true)
    expect(video.src).toBe('/m/m_second?proxy=1')
    expect(video.listenerCount('loadedmetadata')).toBe(1)
    expect(video.listenerCount('error')).toBe(1)
    expect(setCurrentTime).not.toHaveBeenCalled()

    video.emit('loadedmetadata')
    expect(setCurrentTime).toHaveBeenCalledTimes(1)
    expect(setCurrentTime).toHaveBeenCalledWith(14)
  })

  it('swallows transient seek errors inside loadedmetadata', () => {
    const { video, setCurrentTime } = createFakeVideo({
      src: '/m/m_clip',
      currentTime: 7.5,
      onSetCurrentTime() {
        throw new Error('InvalidStateError')
      },
    })

    expect(retryVideoProxy(video as unknown as HTMLVideoElement)).toBe(true)
    expect(() => video.emit('loadedmetadata')).not.toThrow()
    expect(setCurrentTime).toHaveBeenCalledWith(7.5)
  })

  it('keeps proxy fallback guards and resume behavior intact', () => {
    const empty = createFakeVideo({ src: null })
    expect(retryVideoProxy(empty.video as unknown as HTMLVideoElement)).toBe(false)

    const poster = createFakeVideo({ src: '/api/storage/sign?key=video%2Fclip.mp4&poster=480' })
    expect(retryVideoProxy(poster.video as unknown as HTMLVideoElement)).toBe(false)

    const external = createFakeVideo({ src: 'https://example.org/m/m_clip' })
    expect(retryVideoProxy(external.video as unknown as HTMLVideoElement)).toBe(false)

    const proxiedMedia = createFakeVideo({ src: '/m/m_clip?proxy=1' })
    expect(retryVideoProxy(proxiedMedia.video as unknown as HTMLVideoElement)).toBe(false)

    const signed = createFakeVideo({
      src: toPlayableVideoUrl('video/clip.mp4')!,
      paused: true,
      preload: 'none',
    })
    expect(retryVideoProxy(signed.video as unknown as HTMLVideoElement)).toBe(true)
    expect(signed.video.src).toBe('/api/storage/sign?key=video%2Fclip.mp4&playback=1&proxy=1')
    expect(signed.play).toHaveBeenCalledTimes(1)
    expect(retryVideoProxy(signed.video as unknown as HTMLVideoElement)).toBe(false)

    const pausedMetadata = createFakeVideo({
      src: '/m/m_clip',
      paused: true,
      autoplay: false,
      preload: 'metadata',
    })
    expect(retryVideoProxy(pausedMetadata.video as unknown as HTMLVideoElement)).toBe(true)
    expect(pausedMetadata.play).not.toHaveBeenCalled()
  })
})
