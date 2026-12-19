import { collectRequirements, collectSkillLinks } from './skill-references'

// Only use purpose statements in the main file. Never inspect unrelated package
// files or send script fragments to the model as part of this index.
export function referencePurposes(main: string, files: Record<string, string>, forSelection = false) {
  const purposes = new Map<string, string>()
  let fence = false
  for (const line of main.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fence = !fence
      continue
    }
    if (fence || line.length > 1024) continue
    const links = new Set<string>()
    collectSkillLinks(line, 'SKILL.md', files, links)
    if (links.size !== 1) continue
    const [path] = links
    if (!Object.hasOwn(files, path) || !files[path]?.trim()) continue
    const description = line
      .replace(/\[[^\]]*\]\([^)]*\)|`[^`]+`/g, ' ')
      .replace(path, ' ')
      .trim()
    if (forSelection && /不要读取|禁止使用|不得读取|never (?:use|read)|must not (?:use|read)/i.test(description))
      continue
    const purpose = /(?:用于|适用于|使用场景[:：]|当|如果|\b(?:use for|when|if|for)\s+)([^。；;\n]{2,128})/i
      .exec(description)?.[1]
      ?.trim()
    if (purpose && !/仅保存|无需读取|禁止读取|do not (?:use|read)/i.test(description)) purposes.set(path, purpose)
  }
  return purposes
}

// A lexical match is a suggestion only. The operator selects the actual inputs.
export function suggestReferences(main: string, files: Record<string, string>, selected: string[], source: string) {
  const text = source.slice(0, 400000).toLowerCase()
  if (!text) return []
  const terms = new Set(text.match(/[a-z][a-z0-9-]{3,}/g) || [])
  const segmenter =
    typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : undefined
  const rows = []
  for (const [path, purpose] of referencePurposes(main, files, true)) {
    if (selected.includes(path)) continue
    const hits = new Set<string>()
    for (const word of purpose.toLowerCase().match(/[a-z][a-z0-9-]{3,}|[\p{Script=Han}]{2,}/gu) || []) {
      if (terms.has(word) && !/^(?:this|that|with|from|your|when|then|into|only)$/.test(word)) hits.add(word)
      if (!/^\p{Script=Han}/u.test(word)) continue
      const parts = segmenter ? Array.from(segmenter.segment(word), (p) => p.segment) : [word]
      for (const part of parts) {
        if (
          part.length >= 2 &&
          text.includes(part) &&
          !/^(?:以及|通过|可以|需要|根据|相关|使用|进行|用于|包含|当前|本次|内容|其他|提供|输入|输出|完整|规则|要求|模型|示例|文件)$/.test(
            part,
          )
        )
          hits.add(part)
      }
    }
    if (hits.size) rows.push({ path, hits: [...hits].slice(0, 4), chars: files[path].length })
  }
  return rows.sort((a, b) => b.hits.length - a.hits.length || a.chars - b.chars).slice(0, 4)
}

// Plan locally, then submit the exact visible list using the existing paths protocol.
// Dependencies are atomic: a missing file or a budget overflow skips that entire suggestion.
export function planReferences(
  files: Record<string, string>,
  selected: string[],
  suggestions: ReturnType<typeof suggestReferences>,
  budget = 20000,
) {
  const initial = new Set(['SKILL.md', ...selected])
  const cost = (path: string) => (Object.hasOwn(files, path) && typeof files[path] === 'string' ? `【${path}】\n${files[path]}\n`.length : 0)
  const available = Math.max(0, Math.min(budget, 200000 - [...initial].reduce((n, p) => n + cost(p), 0)))
  const added = new Set<string>()
  const skipped: string[] = []
  let chars = 0
  for (const { path } of suggestions) {
    if (initial.has(path) || added.has(path)) continue
    const group = new Set([path])
    let reason = ''
    for (const file of group) {
      if (!Object.hasOwn(files, file) || !files[file].trim()) {
        reason = `缺少 ${file}`
        break
      }
      if (/\.(?:mdx?|txt)$/i.test(file)) collectRequirements(files[file], file, files, group)
    }
    const extra = [...group].filter((p) => !initial.has(p) && !added.has(p))
    const size = extra.reduce((n, p) => n + cost(p), 0)
    if (!reason && (chars + size > available || initial.size + added.size + extra.length > 256))
      reason = '超过预载上限'
    if (reason) {
      skipped.push(`${path} · ${reason}`)
      continue
    }
    chars += size
    extra.forEach((p) => added.add(p))
  }
  return { paths: [...added], chars, skipped }
}
