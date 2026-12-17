// Only package-local text references are eligible for automatic reads. No URL or filesystem I/O.
const textFile = /\.(?:md|mdx|txt|json|jsonl|ya?ml|csv|tsv|xml|toml)$/i
const directive = /必读|必须(?:先)?(?:读取|阅读|加载)|强制(?:先)?读取|\b(?:must (?:read|load)|required (?:reading|files|references|resources))\b/i
const heading = /^(?:必读(?:资料|文件|参考)?|required (?:reading|files|references|resources))\s*[:：]?$/i
const optional = /^(?:按需|可选|optional|if needed|do not|无需|不必)/i

function localPath(raw: string, from: string, files?: Record<string,string>) {
  let path: string
  try { path = decodeURIComponent(raw.split(/[?#]/)[0]).replace(/^\.\//, '') } catch { return }
  if (!textFile.test(path) || path.length > 240 || /[\\:\x00-\x1f]|(?:^|\/)(?:\.{0,2}|scripts)(?:\/|$)/i.test(path)) return
  const relative = from.slice(0,from.lastIndexOf('/') + 1) + path
  if (files && Object.hasOwn(files,relative)) return relative
  if (files && Object.hasOwn(files,path)) return path
  return relative
}

export function collectSkillLinks(text: string, from: string, files: Record<string,string> | undefined, target: Set<string>) {
  // Consume links as a whole so a suffix of a URL or ../ path never becomes a local read.
  const link = /\[[^\]\n]*\]\((?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\)|`([^`\n]+)`|(?:^|[\s，、：（）()→])((?:\.\/)?[\p{L}\p{N}._/-]+\.[a-z0-9]+)(?=$|[\s,，。；;：、)）→.!])/giu
  for (const m of text.matchAll(link)) {
    const path = localPath(m[1] || m[2] || m[3] || m[4],from,files)
    if (path && path !== 'SKILL.md' && path !== from) target.add(path)
  }
}

export function collectRequirements(text:string, from:string, files:Record<string,string> | undefined, target:Set<string>) {
  let list = false, fence = false
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(raw)) { fence = !fence; continue }
    if (fence || !raw.trim()) continue
    const title = raw.trim().replace(/^#+\s*/, '').replace(/\*\*/g,'')
    if (heading.test(title)) { list = true; continue }
    const bullet = /^(?:[-*+]|\d+[.)])\s+/.test(title)
    if (!bullet) list = false
    for (const sentence of title.split(/[。；;]|\.\s+/)) {
      const body = sentence.replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim()
      if (optional.test(body) || /(?:不必读|非必读|无需必读)/.test(body)) continue
      if (list || directive.test(body)) collectSkillLinks(body.split(/(?:，|,|\s)(?:可选|按需|optional\b)/i)[0],from,files,target)
    }
  }
}
