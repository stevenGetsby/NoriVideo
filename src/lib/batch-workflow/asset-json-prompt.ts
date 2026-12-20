// Some DeepSeek routes emit DSML as assistant text instead of native tool calls.
// Expand progressive Skill documents from the already resolved package, never from disk.
export const skillMenuEnd = '当核心指令已足以精准完成输出时可直接输出最终合法 JSON；遇到细则边界、格式模板或自检需求时再按需调取对应文件/脚本。'

export function inlineAssetPrompt(action: string, model: string, prompt: string, pkg: unknown): string | null {
  const storyboard = /^batch-workflow\.storyboard(?:\.chunk_\d+)?$/.test(action)
  if ((!storyboard && action !== 'batch-workflow.asset_extraction') || model !== 'openlux::deepseek-v4.1-flash') return null
  if (!pkg || typeof pkg !== 'object' || !('files' in pkg) || !pkg.files || typeof pkg.files !== 'object') return null
  const manifest = prompt.indexOf('【Agent Skill 渐进式披露目录 (')
  if (manifest <= 0) return null
  // The storyboard builder appends continuity, mode and timing constraints AFTER the tool menu.
  const menuEnd = prompt.indexOf(skillMenuEnd, manifest)
  if (storyboard && menuEnd < 0) return null
  const suffix = menuEnd < 0 ? '' : prompt.slice(menuEnd + skillMenuEnd.length).trim()
  const documents = new Map<string, string>()
  for (const [path, text] of Object.entries(pkg.files)) {
    if (!/^(references|assets)\//.test(path)) continue
    if (!storyboard && path === 'assets/few-shot-examples.json') continue
    if (/^(references|assets)\/[^/]+\.(md|json|txt)$/.test(path) && typeof text === 'string') {
      documents.set(path, text)
    } else if (storyboard) return null
  }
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
  if (links.some(match => !documents.get(match[1])?.trim())) return null
  const parts = [core.replace(/(?:^\s*\{\s*\n)?^-> 详见 `([^`]+)`$/gm, (_match, path: string) => {
    return `\n[${path}]\n${documents.get(path)}`
  })]
  for (const link of links) documents.delete(link[1])
  if (checklist) parts.push(`质量自查清单${checklist}`)
  for (const [path, text] of documents) parts.push(`[${path}]\n${text}`)
  if (suffix) parts.push(suffix)
  parts.push(storyboard
    ? '参考资料已随正文提供。直接返回包含 shots 数组的完整分镜 JSON 对象，不要调用工具、输出工具标签或附加解释。'
    : '所有参考规则均已提供。直接返回完整的资产 JSON 对象，禁止调用工具、输出工具标签或附加解释。')
  const result = parts.join('\n\n')
  return result.length <= 24000 ? result : null
}

export function isSkillToolText(content: string): boolean {
  // Only classify a leading envelope. Dialogue and visual prompts can quote these tags verbatim.
  return /^\s*(?:```(?:xml|text|json)?\s*)?<(?:[｜|]{1,2}DSML[｜|]{1,2}\s+(?:calls|invoke|function_calls)|tool_calls?|function_calls?|invoke\s+name\s*=\s*["'](?:read_skill_file|list_skill_files|run_skill_script)["'])(?=[\s/>])/i.test(content)
}
