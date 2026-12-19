import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { extractVoiceAudioFromVideo } from '@/lib/media/video-audio'
import { probeMediaDurationSeconds } from '@/lib/media/duration-probe'
const available = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0

describe.skipIf(!available)('real FFmpeg voice extraction', () => {
  let directory = '', voiced: Buffer, silent: Buffer
  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'workflow-voice-test-'))
    for (const withAudio of [true, false]) {
      const output = path.join(directory, withAudio ? 'voiced.mp4' : 'silent.mp4')
      const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=32x32:r=10',
        ...(withAudio ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'] : []),
        '-t', '2', '-c:v', 'libx264', ...(withAudio ? ['-c:a', 'aac'] : []), output])
      if (result.status !== 0) throw new Error('Unable to build synthetic audio fixture')
      if (withAudio) voiced = await readFile(output)
      else silent = await readFile(output)
    }
  })
  afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })
  it('cuts only the requested interval and preserves the original full-track API', async () => {
    const original = Buffer.from(voiced)
    const clip = await extractVoiceAudioFromVideo(voiced, { startSec: 0.5, endSec: 1.5 })
    const duration = await probeMediaDurationSeconds(clip)
    expect(duration).toBeGreaterThanOrEqual(1)
    expect(duration).toBeLessThan(1.15)
    const full = await extractVoiceAudioFromVideo(voiced)
    expect(await probeMediaDurationSeconds(full)).toBeGreaterThanOrEqual(2)
    expect(voiced).toEqual(original)
  })
  it('rejects a silent video and invalid intervals', async () => {
    await expect(extractVoiceAudioFromVideo(silent, { startSec: 0, endSec: 1 })).rejects.toThrow()
    await expect(extractVoiceAudioFromVideo(voiced, { startSec: -1, endSec: 1 })).rejects.toThrow('区间')
  })
})
