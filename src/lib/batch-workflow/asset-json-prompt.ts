// Some DeepSeek routes emit DSML as assistant text instead of native tool calls.
// Expand generated Skill links from the already resolved package, never from disk.
export function inlineAssetPrompt(action: string, model: string, prompt: string, pkg: unknown): string | null {
  if (action !== 'batch-workflow.asset_extraction' || model !== 'openlux::deepseek-v4.1-flash') return null
  if (!pkg || typeof pkg !== 'object' || !('files' in pkg) || !pkg.files || typeof pkg.files !== 'object') return null
  const manifest = prompt.indexOf('【Agent Skill 渐进式披露目录 (')
  const navigation = prompt.indexOf('## Skill 目录与按需工具导航')
  if (navigation < 0 || manifest <= navigation) return null
  const documents = new Map(Object.entries(pkg.files).filter(([path, text]) =>
    /^(references|assets)\/[^/]+\.(md|json|txt)$/.test(path) && typeof text === 'string' && path !== 'assets/few-shot-examples.json',
  ))
  const core = prompt.slice(0, navigation).trimEnd()
  const links = [...core.matchAll(/^-> 详见 `([^`]+)`$/gm)]
  if (!links.length || links.some(match => !documents.has(match[1]))) return null
  const checklist = prompt.slice(navigation, manifest).split('---\n质量自查清单')[1]?.split('\n---')[0]
  const parts = [core.replace(/(?:^\s*\{\s*\n)?^-> 详见 `([^`]+)`$/gm, (_match, path: string) => {
    return `\n[${path}]\n${documents.get(path)}`
  })]
  for (const link of links) documents.delete(link[1])
  if (checklist) parts.push(`质量自查清单${checklist}`)
  for (const [path, text] of documents) parts.push(`[${path}]\n${text}`)
  parts.push('所有参考规则均已提供。直接返回完整的资产 JSON 对象，禁止调用工具、输出工具标签或附加解释。')
  const result = parts.join('\n\n')
  return result.length <= 24000 ? result : null
}

export function isSkillToolText(content: string): boolean {
  return /^\s*<[｜|]{2}DSML[｜|]{2}\s+(?:calls|invoke)\b/i.test(content)
}
