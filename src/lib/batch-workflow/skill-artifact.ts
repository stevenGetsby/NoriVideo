// Lossless syntax recovery for completed JSON artifacts only. Never repair a tool call,
// invent a value or balance a truncated document. The consumer still validates its schema.
export function artifactBody(raw: string) {
  return raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i,'$1')
}

export function uniqueKeys(text: string) {
  const frames: Set<string>[] = []
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    const token = m[0]
    if (token === '{') frames.push(new Set())
    else if (token === '}') frames.pop()
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0,-1))
      const keys = frames.at(-1)
      if (!keys || keys.has(key)) return false
      keys.add(key)
    }
  }
  return true
}

export function parseArtifact(raw:string) {
  const body = artifactBody(raw)
  try { return { value:JSON.parse(body), change:undefined } }
  catch (original) {
    if (!body.startsWith('{') || !body.endsWith('}') || body.length > 400000) throw original
    let separator = -1
    let inString = false, start = -1, first = -1, count = 0
    let escaped = '', last = 0
    for (let i=0; i<body.length; i++) {
      const c = body[i]
      if (inString && c === '\\') { i++; continue }
      if (c === '"') { inString = !inString; if (inString && first < 0) start = i; continue }
      if (!inString && c === '，') {
        if (separator >= 0) throw original
        separator = i
      }
      if (!inString || !['\n','\r','\t'].includes(c)) continue
      if (first < 0) first = i
      if (++count > 32) break
      escaped += body.slice(last,i) + JSON.stringify(c).slice(1,-1)
      last = i+1
    }
    // A single full-width separator between JSON strings. Never change punctuation in prose.
    if (separator >= 0 && first < 0) {
      if (!body.slice(0,separator).trimEnd().endsWith('"') || !body.slice(separator+1).trimStart().startsWith('"')) throw original
      const fixed = body.slice(0,separator) + ',' + body.slice(separator+1)
      const value = JSON.parse(fixed)
      if (!Array.isArray(value.shots) || !uniqueKeys(fixed) ||
        ['tool','tools','tool_calls','toolCalls','function_call','calls','name','arguments'].some(k=>Object.hasOwn(value,k))) throw original
      return {value, change:{line:body.slice(0,separator).split('\n').length,column:separator-body.lastIndexOf('\n',separator-1),kind:'修复分镜 JSON 字段间的中文逗号'}}
    }
    if (first < 0 || start < 0 || !/:\s*$/.test(body.slice(0,start))) throw original
    let fixed = escaped + body.slice(last), kind = '转义字符串内的换行或制表符'
    let value: unknown
    try {
      if (count > 32) throw original
      value = JSON.parse(fixed)
    } catch {
      // One nonempty object value at a line end immediately before the object's closing brace.
      if (!/^\r?\n[ \t]*\}/.test(body.slice(first)) || !body.slice(start+1,first).trim()) throw original
      fixed = body.slice(0,first) + '"' + body.slice(first)
      kind = '补齐字段末尾的双引号'
      try { value = JSON.parse(fixed) } catch { throw original }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value) || !uniqueKeys(fixed) ||
        ['tool','tools','tool_calls','toolCalls','function_call'].some(k=>Object.hasOwn(value,k))) throw original
    const line = body.slice(0,first).split('\n').length
    const column = first - body.lastIndexOf('\n',first-1)
    return { value, change:{ line, column, kind } }
  }
}

export function outlineText(report?: {turns: {action:string; text:string; truncated?:boolean}[]}) {
  const turns = report?.turns.filter(t=>t.action.endsWith('.bible') && !t.truncated) || []
  const raw = turns.at(-1)?.text
  if (!raw) return undefined
  try {
    const {value,change} = parseArtifact(raw)
    return change ? JSON.stringify(value) : artifactBody(raw)
  } catch { return undefined }
}
