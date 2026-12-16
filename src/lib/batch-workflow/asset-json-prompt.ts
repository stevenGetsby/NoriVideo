// Some DeepSeek routes emit DSML as assistant text instead of native tool calls.
// Expand progressive Skill documents from the already resolved package, never from disk.
export function inlineAssetPrompt(action: string, model: string, prompt: string, pkg: unknown): string | null {
  if (action !== 'batch-workflow.asset_extraction' || model !== 'openlux::deepseek-v4.1-flash') return null
  if (!pkg || typeof pkg !== 'object' || !('files' in pkg) || !pkg.files || typeof pkg.files !== 'object') return null
  const manifest = prompt.indexOf('【Agent Skill 渐进式披露目录 (')
  if (manifest <= 0) return null
  const documents = new Map(Object.entries(pkg.files).filter(([path, text]) =>
    /^(references|assets)\/[^/]+\.(md|json|txt)$/.test(path) && typeof text === 'string' && path !== 'assets/few-shot-examples.json',
  ))
  if (documents.size === 0) return null
  const legacyNavigation = prompt.indexOf('## Skill 目录与按需工具导航')
  const modularNavigation = prompt.indexOf('## Skill 目录与按需参考')
  const navigation = legacyNavigation >= 0 && legacyNavigation < manifest
    ? legacyNavigation
    : modularNavigation >= 0 && modularNavigation < manifest
      ? modularNavigation
      : -1
  const beforeManifest = prompt.slice(0, manifest).replace(/\n+---\s*$/, '').trimEnd()
  const qcMatch = beforeManifest.match(/\n*---\n+质量自查清单([\s\S]*)$/)
  const checklist = qcMatch ? qcMatch[1].trimEnd() : undefined
  const withoutQc = qcMatch && typeof qcMatch.index === 'number'
    ? beforeManifest.slice(0, qcMatch.index).trimEnd()
    : beforeManifest
  const core = navigation >= 0 && navigation < withoutQc.length
    ? withoutQc.slice(0, navigation).trimEnd()
    : withoutQc
  const links = [...core.matchAll(/^-> 详见 `([^`]+)`$/gm)]
  if (legacyNavigation >= 0 && !links.length) return null
  if (links.some(match => !documents.has(match[1]))) return null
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
