import { letters, quotations } from '../skill-agent/shot-timeline.mjs'
import {
  alignedSpeechTrack,
  matchesContinuousSpeech,
  StrictBoardError,
  verifyStrictShots as checkShots,
} from './board-source'
import type { Cut } from './grouped-script'

// Only copy an existing, attributed line into its own time window. A separate
// dialogue field is evidence only when it agrees with the entire source list.
function attributedLines(dialogue: unknown, source: Cut[]) {
  if (typeof dialogue !== 'string') return false
  const lines = source.map((c) => c.line?.trim()).filter((line): line is string => !!line)
  const entries = dialogue
    .split(/[／/\n]/)
    .map((v) => v.trim())
    .filter(Boolean)
  return entries.length === lines.length && lines.every((line, i) => line === entries[i])
}

export function recoverShotSpeech(shot: Record<string, unknown>, source: Cut[]) {
  if (typeof shot.videoPrompt !== 'string' || (!shot.dialogue && !/(?:更正为|修正为|改为)/.test(shot.videoPrompt)))
    return
  const original = shot.videoPrompt
  const duration = Number(shot.durationSec)
  const timeline = alignedSpeechTrack(original, duration, source)
  if (!timeline) return
  const edits: { start: number; end: number; text: string; note: string }[] = []
  const verified = attributedLines(shot.dialogue, source)
  for (const [i, cut] of source.entries()) {
    const line = cut.line?.trim()
    if (!line || cut.carry || source[i + 1]?.carry) continue
    const quotes = quotations(line)
    if (quotes.length !== 1 || quotes[0].kind !== 'speech' || !quotes[0].words) continue
    const { body, bodyOffset, lines } = timeline.cuts[i]
    if (lines.length === 2) {
      const correction = /“([^“”\n]+)”\s*(?:更正为|修正为|改为)\s*“([^“”\n]+)”/.exec(body)
      if (
        !correction ||
        correction[1] !== lines[0] ||
        correction[2] !== lines[1] ||
        correction[2] !== quotes[0].value ||
        letters(correction[1]) !== letters(correction[2])
      )
        continue
      const start = bodyOffset + correction.index
      edits.push({
        start,
        end: start + correction[0].length,
        text: `“${correction[2]}”`,
        note: `小镜 ${cut.id} 仅保留模型明确更正且与原稿一致的台词`,
      })
    } else if (!lines.length && verified) {
      const speaker = /^([\p{L}\p{N}·]{1,20})(?:[（(][^()（）\n]{1,40}[）)])?[:：]\s*“[^“”\n]+”$/u.exec(line)?.[1]
      if (
        !speaker ||
        !body.includes(speaker) ||
        quotations(body).length ||
        /沉默|静默|无声|不说|闭口|无对白|无台词|旁白|台词|开口|说|喊|问|对白|画外|口型|禁声|静音|默默|无言|没有声音|silent|no speech/i.test(
          body,
        )
      )
        continue
      if (
        source.some(
          (c, j) =>
            j !== i &&
            c.line &&
            (letters(c.line).includes(quotes[0].words) ||
              (c.line.split(/[（(:：]/)[0] !== speaker && body.includes(c.line.split(/[（(:：]/)[0]))),
        )
      )
        continue
      if (letters(body).includes(quotes[0].words) || line.includes('@')) continue
      // The time regex starts at the first digit, so the next opening
      // bracket belongs to the next timecode, not to this action.
      const action = i + 1 < timeline.cuts.length ? body.replace(/[【[（(〈<［]\s*$/u, '') : body
      const end = bodyOffset + action.trimEnd().length
      edits.push({ start: end, end, text: ` ${line}`, note: `小镜 ${cut.id} 从独立对白字段补回原稿同一角色的台词` })
    }
  }
  if (!edits.length) return
  let videoPrompt = original
  for (const edit of [...edits].reverse())
    videoPrompt = videoPrompt.slice(0, edit.start) + edit.text + videoPrompt.slice(edit.end)
  if (!matchesContinuousSpeech(videoPrompt, duration, source, false)) return
  return { videoPrompt, notes: edits.map((e) => e.note) }
}

// Apply only to parsed stage rows. Keep the original model turns and earlier
// reviewed output intact, and commit no edits if any row fails validation.
export function verifyPackageShots(
  raw: unknown,
  units: readonly { unitIndex: number; durationSec: number; payload?: unknown }[],
  events: string[],
) {
  if (!Array.isArray(raw) || raw.length !== units.length) return checkShots(raw, units)
  const notes: string[] = []
  const checked = raw.map((shot, i) => {
    const cuts = (units[i].payload as { cuts?: Cut[] } | undefined)?.cuts
    if (!cuts?.length || !shot || Number(shot.sceneIndex) !== units[i].unitIndex) return shot
    const result = recoverShotSpeech(shot, cuts)
    if (/”\s*(?:更正为|修正为)\s*“/.test(String(result?.videoPrompt ?? shot.videoPrompt))) {
      throw new StrictBoardError(`第 ${units[i].unitIndex} 组存在无法与原稿核实的双版本台词，请人工确认。`)
    }
    if (!result) return shot
    notes.push(...result.notes.map((note) => `第 ${units[i].unitIndex} 组 · ${note}，已保留原始返回`))
    return { ...shot, videoPrompt: result.videoPrompt }
  })
  checkShots(checked, units)
  checked.forEach((row, i) => {
    if (row !== raw[i]) raw[i] = row
  })
  events.push(...notes)
}
