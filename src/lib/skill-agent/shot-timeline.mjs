// Read-only view of a shot. All offsets are local to the submitted clip.
// No generator-specific headings, source ids or asset names are required.
const range =
  /(?<![\d:])(\d{1,3}):([0-5]\d(?:[.,]\d{1,3})?)\s*(?:--?>|[-–—~～至])\s*(?:(\d{1,3}):)?([0-5]?\d(?:[.,]\d{1,3})?)(?![\d:]|[.,]\d)/g
const quote = /“([^”\n]*)”|"([^"\n]*)"|「([^」\n]*)」|『([^』\n]*)』/g
export const letters = (s) => s.replace(/[^\p{L}\p{N}]/gu, '')
const seconds = (minutes, value) => Number(minutes) * 60 + Number(value.replace(',', '.'))

/** @param {string} text */
export function quotations(text) {
  const entries = []
  let spoken = ''
  for (const m of text.matchAll(quote)) {
    const value = m.slice(1).find((v) => v !== undefined)
    const before = text.slice(Math.max(0, m.index - 32), m.index).trimEnd()
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 16).trimStart()
    const words = letters(value.replace(range, ''))
    let kind = 'speech'
    if (/(?:说|问|答|喊|念|旁白|对白|台词|画外音|反问|追问|重复确认|出声确认|低声确认|\bsays?|\bdialogue|\bvoiceover)\s*[:：]?$/i.test(before))
      kind = 'speech'
    else if (
      words &&
      entries.at(-1)?.kind === 'speech' &&
      entries.at(-1)?.words === words &&
      /^(?:的)?(?:尾音|余音|尾声|尾韵)/.test(after) &&
      /不重复|不起新句|不重新起句/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 45).split(/[。！？；\n“”「」『』"]/)[0])
    )
      kind = 'reaction'
    else if (/^(?:等)?文字/.test(after) && /(?:不出现|禁止出现|不生成)$/.test(before)) kind = 'direction'
    else if (/^对应/.test(after) && /手势落点与$/.test(before)) kind = 'direction'
    else if (/(?:字幕|叠字|花字|水印|标题卡|caption|overlay)\s*[:：]?$/i.test(before)) kind = 'overlay'
    else if (
      /(?:标识|光标|牌面|投影|图牌|警示文字|画内文字|屏幕|显示屏|屏显|投射|浮现|hologram|display)(?:[^，。；！？\n“”]{0,12})$/i.test(
        before,
      ) ||
      /^(?:数字光标|警示光标|时间光标|数字光牌|光牌|全息标识|（画内投影)/.test(after) ||
      (/(?:数字|数值|字样|文字|图案|符号)$/.test(before) && /^(?:是|为|属于)(?:[^，。；！？“”]{0,8})(?:投影|全息|光标|屏显)/.test(after)) ||
      /(?:光标|投影|屏幕|显示屏|时间轴|电子牌)[^。；！？\n“”]{0,22}(?:定格在|停在|显示为|停留在|切换到)[:：]?$/.test(before)
    )
      kind = 'display'
    else if (/(?:招牌|包装|吊牌|路牌|铭牌|标签|sign|label)(?:上|写着|印有|上的字样| reads)?\s*[:：]?$/i.test(before))
      kind = 'prop'
    else if (
      (/(?:如同|犹如|好似|像|如)$/.test(before) && /^(?:般|一般|一样|似的)/.test(after)) ||
      /^(?:的)?(?:手势|动作|疑问神情|神情|表情|姿势)/.test(after) ||
      /(?:堆成|形似|形如|形容为|比作|仿佛是)(?:的)?$/.test(before)
    )
      kind = 'direction'
    else if (words && spoken.includes(words) && /(?:听到|听见|听完|听他提到|听她提到|说到)$/.test(before))
      kind = 'reaction'
    if (kind === 'speech') spoken += words
    entries.push({ kind, value, words, offset: m.index })
  }
  return entries
}
export const spokenText = (text) =>
  quotations(text)
    .filter((q) => q.kind === 'speech')
    .map((q) => q.words)
    .join('')

/** @param {string} text @param {number} duration @param {Array<{start:number,end:number,carry?:boolean,id:string}>} source */
export function shotTimeline(text, duration, source = []) {
  const entries = quotations(text)
  const speech = entries.filter((q) => q.kind === 'speech')
  const issues = []
  if (speech.some((q) => q.value.match(range))) issues.push('对白内含时间码')
  const masked = text.replace(quote, (m) => ' '.repeat(m.length))
  const marks = Array.from(masked.matchAll(range), (m) => ({
    start: seconds(m[1], m[2]),
    end: seconds(m[3] ?? m[1], m[4]),
    offset: m.index,
    body: m.index + m[0].length,
  }))
  // Some formats prefix the internal edit list with a whole-clip timecode.
  if (
    marks.length > 1 &&
    marks[0].start === 0 &&
    marks[0].end === duration &&
    marks[1].start === 0 &&
    !speech.some((q) => q.offset < marks[1].offset)
  )
    marks.shift()
  const first = source[0]?.start ?? 0
  const expected = new Map(
    source.map((c) => [`${Math.round((c.start - first) * 1000)}/${Math.round((c.end - first) * 1000)}`, c]),
  )
  let cursor = 0
  const cuts = marks.map((m, i) => {
    const next = marks[i + 1]?.offset ?? text.length
    const body = text.slice(m.body, next)
    const lines = []
    while (cursor < speech.length && speech[cursor].offset < next) {
      if (speech[cursor].offset >= m.body) lines.push(speech[cursor].value)
      cursor++
    }
    const key = `${Math.round(m.start * 1000)}/${Math.round(m.end * 1000)}`
    const origin = expected.get(key)
    expected.delete(key)
    const carry =
      !lines.length &&
      !!(
        origin?.carry ||
        /续音|尾音延续|承接上(?:一)?镜(?:原声|声音|台词)|话音延续|不重复起句|voice continues/i.test(body)
      )
    return { start: m.start, end: m.end, id: origin?.id, body, bodyOffset: m.body, lines, carry }
  })
  const missing = Array.from(expected.values(), (c) => c.id)
  const remaining = new Set(missing)
  if (remaining.size) {
    const byStart = new Map(source.map((c, i) => [Math.round((c.start - first) * 1000), i]))
    for (const cut of cuts) {
      if (cut.id) continue
      const start = byStart.get(Math.round(cut.start * 1000))
      if (start === undefined || !remaining.has(source[start].id)) continue
      let last = start
      while (
        last + 1 < source.length &&
        Math.abs(source[last].end - source[last + 1].start) <= 0.001 &&
        remaining.has(source[last + 1].id) &&
        source[last + 1].end - first <= cut.end + 0.00001
      )
        last++
      if (last > start && Math.abs(source[last].end - first - cut.end) < 0.00001) {
        issues.push(
          `小镜 ${source[start].id} 至 ${source[last].id} 共用 ${cut.start}–${cut.end} 秒，未单列内部切点，请核对。`,
        )
        for (let i = start; i <= last; i++) remaining.delete(source[i].id)
      } else if (start === source.length - 1 && Math.abs(cut.end - duration) <= 0.001 && cut.end > source[start].end - first + 0.001) {
        issues.push(
          `末镜 ${source[start].id} 从原定 ${Number((source[start].end - first).toFixed(3))} 秒延至 ${cut.end} 秒，请核对收尾。`,
        )
        remaining.delete(source[start].id)
      }
    }
  }
  if (remaining.size)
    issues.push(
      `未匹配小镜 ${[...remaining].slice(0, 6).join('、')}${remaining.size > 6 ? ' 等' : ''} 的原稿时间段，请核对剪辑点。`,
    )
  const intro = marks.length ? speech.filter((q) => q.offset < marks[0].offset) : []
  if (intro.length) issues.push('首个时间段之前还有引语，请核对口播时间。')
  const windows = []
  for (const [i, c] of cuts.entries()) {
    if (!Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start >= c.end || c.end > duration + 0.001) {
      issues.push(`时间码越界 · ${c.start}–${c.end} 秒`)
      continue
    }
    if (i && c.start < cuts[i - 1].end - 0.001) issues.push(`时间段重叠或倒序 · ${c.start}–${c.end} 秒`)
    const prev = windows.at(-1)
    if (c.carry && prev && Math.abs(prev.end - c.start) <= 0.001) prev.end = c.end
    if (c.lines.length)
      windows.push({
        start: c.start,
        end: c.end,
        id: c.id,
        chars: letters(c.lines.join('')).length,
        excerpt: c.lines[0].slice(0, 14),
      })
  }
  const spoken = speech.map((q) => q.words).join('')
  if (!windows.length && spoken && duration > 0)
    windows.push({
      start: 0,
      end: duration,
      id: undefined,
      chars: spoken.length,
      excerpt: speech[0].value.slice(0, 14),
    })
  const fast = windows
    .map((w) => ({ ...w, rate: w.chars / (w.end - w.start) }))
    .filter((w) => w.rate > 6.00001)
    .sort((a, b) => b.rate - a.rate)
  if (fast.length) {
    const w = fast[0]
    issues.push(
      `${w.id ? '小镜 ' + w.id + ' · ' : ''}${w.start}–${w.end} 秒「${w.excerpt}」对白偏快，约 ${w.rate.toFixed(1)} 字/秒${fast.length > 1 ? '（共 ' + fast.length + ' 处）' : ''}。`,
    )
  }
  for (const kind of ['display', 'overlay']) {
    const labels = [...new Set(entries.filter((q) => q.kind === kind).map((q) => q.value))]
    if (labels.length)
      issues.push(
        `${kind === 'display' ? '画内投影或标识，请确认是否留给后期' : '检测到叠字要求，请核对无字幕设置'} · ${labels
          .slice(0, 3)
          .map((v) => '「' + v.slice(0, 28) + '」')
          .join('、')}`,
      )
  }
  return { cuts, spoken, entries, windows, fast, issues, missing }
}
