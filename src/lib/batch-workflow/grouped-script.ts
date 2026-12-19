import type { OriginalScriptArtifact, OriginalScriptBeat } from './types'

// A heading is structural only when it has its own line. A row in the index also
// containing a range is not a second copy of the production shot.
const group =
  /^(?:#{1,6}\s*|【|\[)?\s*(?:大镜头|镜头组|分镜组|镜组|视频段|Shot\s*Group|Sequence)\s*(\d+)(?=[\s｜|:：】\].-]|$)/i
const child =
  /^(?:#{1,6}\s*|【|\[)?\s*(?:小镜号|小镜头|子镜头|子镜号|分镜|镜号|镜头|Shot|Cut)\s*(\d+(?:[-.]?[a-z0-9]+)?)(?=[\s｜|:：】\].-]|$)/i
const speech =
  /^(?:对应)?(?:旁白\s*[\/／和与]\s*台词|台词[\/／]旁白|台词|旁白|对白|对话|Dialogue|Voiceover)\s*[:：]\s*(.*)$/i
const footer = /^(?:【|\[|#+\s*)?(?:配音与剪辑备注|核对信息|剪辑备注|制作备注|附录|全片总时长|总计|Notes\b)/i
const duration = /^(?:镜头时长|时长|总时长|Duration)\s*[:：]\s*([\d.]+)\s*(?:秒|s)/i
export type Cut = { id: string; start: number; end: number; action: string; line?: string; carry?: boolean }
type Range = { startSec: number; endSec: number }
type ReadRange = (line: string) => Range | null
export function groupedScript(
  text: string,
  title: string | undefined,
  range: ReadRange,
): OriginalScriptArtifact | undefined {
  const lines = text
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
  if (!lines.some((x) => group.test(x)) || !lines.some((x) => child.test(x))) return
  const groups: { id: string; heading: string; span?: Range; count?: number; seconds?: number; cuts: Cut[] }[] = []
  const speakers = new Set<string>(),
    locations = new Set<string>()
  let current: (typeof groups)[number] | undefined,
    cut: Cut | undefined,
    issue: string | undefined,
    declaredTotal: number | undefined
  const problem = (message: string) => {
    issue ??= message
  }
  let notes = false
  for (const line of lines) {
    const outer = line.match(group)
    if (outer) {
      if (range(line) && !line.startsWith('【') && /包含|场景[：:]|总时长/.test(line)) continue
      current = { id: outer[1], heading: line, cuts: [], span: range(line) ?? undefined }
      groups.push(current)
      cut = undefined
      notes = false
      continue
    }
    const total = line.match(/^全片总时长\s*[:：]\s*([\d.]+)秒/)
    if (total) declaredTotal = Number(total[1])
    if (footer.test(line)) {
      notes = true
      continue
    }
    if (!current || notes || /^[-_=─━═—·\s]+$|^【场景段|^(?:字幕|花字|后期叠字)[:：]/.test(line)) continue
    const inner = line.match(child)
    if (inner) {
      cut = { id: inner[1], start: NaN, end: NaN, action: '' }
      current.cuts.push(cut)
      const span = range(line)
      if (span) {
        cut.start = span.startSec
        cut.end = span.endSec
      }
      continue
    }
    if (!cut) {
      const span = range(line)
      if (span) current.span = span
      const count = line.match(/^包含(?:小镜头|子镜头|镜头)\s*[:：]\s*(\d+)/)
      if (count) current.count = Number(count[1])
      const seconds = line.match(/总时长\s*[:：]\s*([\d.]+)秒/)
      if (seconds) current.seconds = Number(seconds[1])
      continue
    }
    if (/^(?:镜头时长|时间码|时间|时长|Duration|Timecode)\s*[:：]/i.test(line)) {
      const span = range(line)
      if (span) {
        cut.start = span.startSec
        cut.end = span.endSec
      }
      const d = line.match(duration)
      if (d && Math.abs(cut.end - cut.start - Number(d[1])) > 0.001)
        problem(`小镜 ${cut.id} 的标注时长与时间码不一致。`)
      continue
    }
    const spoken = line.match(speech)
    if (spoken) {
      const value = spoken[1].trim()
      if (/^(?:承接上|延续上|接上|同上|continued)/i.test(value) && !/[“「"]/.test(value)) {
        cut.carry = true
        continue
      }
      if (!value || /^[（(]?(无|无台词|无对白|留白|静默)[）)]?$/.test(value)) continue
      const clean = value.replace(/([”」"])\s*[（(](?:原句|配音|连续覆盖).*?[）)]$/, '$1')
      cut.line = [cut.line, clean].filter(Boolean).join('\n')
      const name = clean.match(/^([^：:（(]{1,20})(?:[（(].*?[）)])?[:：]/)?.[1]
      if (name && !/^(?:解说|旁白|画外音)$/.test(name)) speakers.add(name)
      continue
    }
    const loc = line.match(/^场景[:：]\s*(.+)/)?.[1]
    if (loc) locations.add(loc)
    cut.action += line + '\n'
  }
  if (!groups.length) return
  const expectedGroups = Number(text.match(/(?:全片共|全部归入)\s*(\d+)\s*个(?:大镜头|镜组|镜头组)/)?.[1])
  const expectedCuts = Number(text.match(/(?:原有|原|全片共)\s*(\d+)\s*个(?:小镜头|子镜头)/)?.[1])
  if (expectedGroups && groups.length !== expectedGroups) problem(`镜组数量与原稿标注的 ${expectedGroups} 组不符。`)
  if (expectedCuts && groups.reduce((n, g) => n + g.cuts.length, 0) !== expectedCuts)
    problem(`子镜头数量与原稿标注的 ${expectedCuts} 镜不符。`)
  const beats: OriginalScriptBeat[] = []
  let last: number | undefined
  const ids = new Set<number>()
  for (const g of groups) {
    const first = g.cuts[0],
      end = g.cuts.at(-1)?.end
    if (!first || end === undefined) {
      problem(`镜组 ${g.id} 缺少子镜头。`)
      continue
    }
    if (ids.has(Number(g.id))) problem(`镜组 ${g.id} 重复，请核对目录与正文。`)
    ids.add(Number(g.id))
    if (g.count !== undefined && g.count !== g.cuts.length) problem(`镜组 ${g.id} 的子镜头数量不符。`)
    if (g.span && (Math.abs(first.start - g.span.startSec) > 0.001 || Math.abs(end - g.span.endSec) > 0.001))
      problem(`镜组 ${g.id} 与子镜头起止时间不符。`)
    if (g.seconds !== undefined && Math.abs(end - first.start - g.seconds) > 0.001)
      problem(`镜组 ${g.id} 的时长不符。`)
    const seen = new Set<string>()
    for (const c of g.cuts) {
      if (seen.has(c.id) || !(c.end > c.start) || !c.action.trim() || (last !== undefined && Math.abs(last - c.start) > 0.001))
        problem(`小镜 ${c.id} 重复、缺少画面或时间码不连续。`)
      seen.add(c.id)
      last = c.end
    }
    beats.push({
      beatIndex: beats.length + 1,
      explicitTiming: true,
      startSec: first.start,
      endSec: end,
      sceneHeading: g.heading,
      cuts: g.cuts,
      visualAction: g.cuts.map((c) => c.action).join('\n'),
      dialogue: g.cuts
        .map((c) => c.line)
        .filter(Boolean)
        .join('\n'),
    })
  }
  const seconds = Number(beats.reduce((sum, b) => sum + Number(b.endSec) - Number(b.startSec), 0).toFixed(3))
  if (declaredTotal !== undefined && Math.abs(declaredTotal - seconds) > 0.001)
    problem('全片总时长与分组时间码不符。')
  if (issue || !Number.isFinite(seconds) || !seconds)
    return {
      sourceMode: 'pasted_script',
      title: title || lines[0],
      fullScriptText: text,
      beats: [],
      characters: [],
      locations: [],
      props: [],
      summary: '分组待核对',
      estimatedDurationSec: 0,
      groupIssue: issue || '无法识别镜组时间码。',
    }
  return {
    sourceMode: 'pasted_script',
    title: title || lines[0],
    fullScriptText: text,
    beats,
    characters: [...speakers].map((name) => ({ name, role: '角色', traits: '原稿对白' })),
    locations: [...locations].map((name) => ({ name, description: '原稿场景' })),
    props: [],
    summary: groups.map((g) => g.heading).join(' · '),
    estimatedDurationSec: seconds,
  }
}
