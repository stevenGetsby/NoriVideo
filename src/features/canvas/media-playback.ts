/**
 * The card player and the enlarged preview show the same file in two different DOM nodes.
 * Keeping one position per media URL lets the preview continue where the card stopped
 * instead of starting over, and lets the card resume after the preview closes.
 */
export type MediaPlayback = { time: number; playing: boolean }

const positions = new Map<string, MediaPlayback>()
const players = new Map<string, Set<HTMLMediaElement>>()

/**
 * Normalizes direct and same-origin proxy variants of the same media object
 * (e.g. `/m/abc` and `/m/abc?proxy=1`) so card and enlarged preview share one
 * handoff key and resume from the same position.
 */
export function normalizePlaybackKey(src: string): string {
  if (!src) return ''
  try {
    const parsed = new URL(src, 'http://localhost')
    if (!parsed.searchParams.has('proxy')) return src
    parsed.searchParams.delete('proxy')
    if (/^https?:\/\//i.test(src)) return parsed.toString()
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return src
  }
}

export function rememberPlayback(src: string, time: number, playing: boolean) {
  const key = normalizePlaybackKey(src)
  if (!key) return
  positions.set(key, { time: Number.isFinite(time) && time > 0 ? time : 0, playing })
}

export function recallPlayback(src: string): MediaPlayback | undefined {
  const key = normalizePlaybackKey(src)
  return key ? positions.get(key) : undefined
}

export function attachMediaPlayer(src: string, media: HTMLMediaElement) {
  const key = normalizePlaybackKey(src)
  if (!key) return () => {}
  const group = players.get(key) ?? new Set<HTMLMediaElement>()
  group.add(media)
  players.set(key, group)
  return () => {
    group.delete(media)
    if (!group.size) players.delete(key)
  }
}

/** Pauses every mounted player of a different file so only one video plays at a time. */
export function pauseOtherMedia(src?: string) {
  const key = src ? normalizePlaybackKey(src) : ''
  for (const [otherSrc, group] of players) {
    if (otherSrc === key) continue
    for (const media of group) if (!media.paused) media.pause()
  }
}

/**
 * Pauses every other player on the same file and returns its exact position, so the
 * enlarged preview can continue from there rather than from the poster frame.
 */
export function handOffMediaPlayback(src: string, keep?: HTMLMediaElement): MediaPlayback | undefined {
  const key = normalizePlaybackKey(src)
  let latest = key ? positions.get(key) : undefined
  for (const media of players.get(key) ?? []) {
    if (media === keep) continue
    if (media.readyState > 0) latest = { time: media.currentTime, playing: !media.paused && !media.ended }
    if (!media.paused) media.pause()
  }
  return latest
}

/** After the enlarged preview closes, the remaining card players jump back to where it stopped. */
export function syncMediaPlayers(src: string, options: { keep?: HTMLMediaElement; resume?: boolean } = {}) {
  const key = normalizePlaybackKey(src)
  const playback = key ? positions.get(key) : undefined
  if (!playback || playback.time <= 0) return
  for (const media of players.get(key) ?? []) {
    if (media === options.keep || media.readyState === 0) continue
    if (media.duration && playback.time >= media.duration - 0.05) continue
    media.currentTime = playback.time
    if (options.resume) void media.play().catch(() => {})
  }
}
