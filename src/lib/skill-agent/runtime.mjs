import { createHash } from 'node:crypto'
import { decodeResult } from './artifacts.mjs'

export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function inspect(files) {
  return {
    hash: digest(
      Object.keys(files)
        .sort()
        .map((key) => [key, files[key]]),
    ),
  }
}

// DeepSeek sometimes sends the tool envelope as content. Do not accept partial
// calls or arbitrary markup. The session separately enforces its read-only allowlist.
export function calls({ content }) {
  const text = content?.trim() ?? ''
  if (!text) throw Error('模型没有返回内容')
  const bare = /^([a-z][a-z0-9_]*)[ \t]*\r?\n([\s\S]+)$/.exec(text)
  if (bare) {
    const [, tool, payload] = bare
    if (!['read_skill_file', 'list_skill_files', 'search_skill_files', 'ask_user'].includes(tool))
      throw Error('工具未授权：' + tool)
    const args = JSON.parse(payload)
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('工具参数必须是单个 JSON 对象')
    const expected = { read_skill_file: 'path', search_skill_files: 'query', ask_user: 'question' }[tool]
    if (Object.keys(args).length !== (expected ? 1 : 0) ||
      (expected && (typeof args[expected] !== 'string' || !args[expected].trim()))) throw Error('工具参数无效')
    if (tool === 'read_skill_file' && /(?:^|\/)\.{1,2}(?:\/|$)|^\/|[\\\x00-\x1f]/.test(args.path)) throw Error('资料路径无效')
    return [{ tool, args }]
  }
  if (/^<[｜|]{2}DSML/.test(text)) {
    const xml = text
      .replaceAll('｜', '|')
      .replaceAll('||DSML||', '')
      .replace(/<([/]?)\s+/g, '<$1')
    if (!/^<calls>[\s\S]*<\/calls>$/.test(xml)) throw Error('工具指令截断')
    const list = []
    const rest = xml.slice(7, -8).replace(/<invoke name="(\w+)">([\s\S]*?)<\/invoke>/g, (_, tool, params) => {
      const args = Object.create(null)
      const remainder = params.replace(
        /<parameter name="(\w+)"(?: string="(?:true|false)")?>([^<]*)<\/parameter>/g,
        (_, key, value) => {
          if (Object.hasOwn(args, key)) throw Error('工具参数重复')
          args[key] = value
          return ''
        },
      )
      if (remainder.trim()) throw Error('工具参数格式无效')
      list.push({ tool, args })
      return ''
    })
    if (!list.length || rest.trim()) throw Error('不完整的工具调用')
    return list
  }
  if (text.includes('DSML｜｜') || text.includes('DSML||')) throw Error('混合工具指令与正文，请分开提交')
  const obj = decodeResult(text)
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.tool !== 'string' || !obj.tool.trim()) {
    return []
  }
  const args = obj.args && typeof obj.args === 'object' && !Array.isArray(obj.args) ? obj.args : {}
  return [{ ...obj, tool: obj.tool.trim(), args }]
}
