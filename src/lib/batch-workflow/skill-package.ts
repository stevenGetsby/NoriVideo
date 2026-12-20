import { skillMenuEnd } from './asset-json-prompt'
import type {
  WorkflowSkillDTO,
  WorkflowSkillFewShotExample,
  WorkflowSkillModelPreferences,
  WorkflowSkillPackage,
  WorkflowSkillPackageEntry,
  WorkflowSkillPackageInput,
  WorkflowSkillPackageMetadata,
  WorkflowSkillQcRules,
  WorkflowStage,
} from './types'

export const SKILL_MD_FILENAME = 'SKILL.md'
export const MAX_SKILL_PACKAGE_FILES = 80
export const MAX_SKILL_FILE_CHARS = 120_000
export const MAX_SKILL_PACKAGE_TOTAL_CHARS = 512_000

const STAGE_DEFAULT_DESC: Record<WorkflowStage, string> = {
  script_analysis: '忠实拆解原视频或剧本文本的镜头节拍、人物/场景/物品与逐字台词',
  script_rewrite: '按洗稿强度与节奏契约改写可开拍的分场剧本并完成统一换皮',
  asset_extraction: '全量归并人物/场景/物品主次资产并输出防穿帮生图提示词',
  storyboard: '按单镜时长与六段式防穿帮规范编排可直接生成视频的分镜脚本',
  video_gen: '依据分镜提示词生成视频',
}

function cleanText(value: unknown, maxLen?: number): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return typeof maxLen === 'number' ? trimmed.slice(0, maxLen) : trimmed
}

export function classifySkillPackagePath(relPath: string): WorkflowSkillPackageEntry['category'] {
  if (relPath === SKILL_MD_FILENAME) return 'skill_md'
  if (relPath.startsWith('scripts/')) return 'scripts'
  if (relPath.startsWith('references/')) return 'references'
  if (relPath.startsWith('assets/')) return 'assets'
  return 'other'
}

export function normalizeSkillPackageRelativePath(rawPath: string): string {
  if (typeof rawPath !== 'string') {
    throw new Error('Skill 文件路径必须为字符串。')
  }
  const replaced = rawPath.replace(/\\/g, '/').trim().replace(/^\.\//, '')
  if (!replaced || replaced.startsWith('/')) {
    throw new Error(`非法的 Skill 文件相对路径：${rawPath}`)
  }
  if (replaced.includes('\0') || replaced.length > 240) {
    throw new Error(`Skill 文件路径不合法或过长：${rawPath}`)
  }
  const parts = replaced.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error(`Skill 文件路径不允许包含空段或上级跳转（..）：${rawPath}`)
    }
    if (/^[\x00-\x1f]/.test(part)) {
      throw new Error(`Skill 文件路径包含非法控制字符：${rawPath}`)
    }
  }
  const normalized = parts.join('/')
  // Canonicalize case of root SKILL.md
  if (normalized.toLowerCase() === 'skill.md') return SKILL_MD_FILENAME
  return normalized
}

export function normalizeSkillDirectoryName(rawDirName: string | undefined, fallbackSlug: string): string {
  const source = cleanText(rawDirName || fallbackSlug, 128) || 'custom-skill'
  return source
    .replace(/[\\/\0]+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    || 'custom-skill'
}

function stripYamlScalarQuotes(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'")
  }
  return trimmed
}

function formatYamlScalar(value: string): string {
  if (/[\n:#"'{}[\],&*?|<>=!%@`]|^\s|\s$/.test(value) || value === '') {
    return JSON.stringify(value)
  }
  return value
}

export function parseSkillMarkdown(
  rawSkillMd: string,
  defaults: {
    name: string
    description?: string | null
    slug: string
    stage: WorkflowStage
    track?: string
    version?: number
  },
): {
  frontmatter: WorkflowSkillPackageMetadata
  instructions: string
  hasFrontmatter: boolean
} {
  const normalized = (rawSkillMd || '').replace(/\r\n?/g, '\n')
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  const parsedMap: Record<string, string> = Object.create(null)
  let body = normalized.trim()
  let hasFrontmatter = false

  if (match) {
    hasFrontmatter = true
    const fmBlock = match[1]
    body = match[2].trim()
    const lines = fmBlock.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      // Nested metadata belongs to the skill. It must never override the stage or name.
      if (!line || /^[\s#]/.test(line)) continue
      const colonIdx = line.indexOf(':')
      if (colonIdx <= 0) continue
      const key = line.slice(0, colonIdx).trim()
      const raw = line.slice(colonIdx + 1).trim()
      if (/^[>|][+-]?$/.test(raw)) {
        const block: string[] = []
        while (i + 1 < lines.length && (!lines[i+1].trim() || /^\s/.test(lines[i+1]))) block.push(lines[++i].trim())
        parsedMap[key] = block.join(raw.startsWith('>') ? ' ' : '\n').trim()
      } else if (key) parsedMap[key] = stripYamlScalarQuotes(raw)
    }
  }

  const parsedVersion = Number(parsedMap.version)
  const rawMode = parsedMap.executionMode || parsedMap['execution-mode']
  const executionMode =
    rawMode === 'progressive_tools' || rawMode === 'inline' || rawMode === 'auto'
      ? rawMode
      : undefined

  const knownKeys = new Set(['name', 'description', 'slug', 'stage', 'track', 'version', 'executionMode', 'execution-mode'])
  const extra: Record<string, string> = {}
  for (const [k, v] of Object.entries(parsedMap)) {
    if (!knownKeys.has(k) && v !== '') extra[k] = v
  }

  const frontmatter: WorkflowSkillPackageMetadata = {
    name: cleanText(parsedMap.name, 191) || defaults.name || defaults.slug,
    description:
      cleanText(parsedMap.description, 1000)
      || cleanText(defaults.description, 1000)
      || STAGE_DEFAULT_DESC[defaults.stage]
      || defaults.name,
    slug: cleanText(parsedMap.slug, 128) || defaults.slug,
    stage: (cleanText(parsedMap.stage, 32) as WorkflowStage) || defaults.stage,
    ...(cleanText(parsedMap.track, 64) || defaults.track
      ? { track: cleanText(parsedMap.track, 64) || defaults.track }
      : {}),
    version: Number.isFinite(parsedVersion) && parsedVersion >= 1
      ? Math.round(parsedVersion)
      : defaults.version,
    ...(executionMode ? { executionMode } : {}),
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  }

  return {
    frontmatter,
    instructions: body,
    hasFrontmatter,
  }
}

export function serializeSkillMarkdown(
  frontmatter: WorkflowSkillPackageMetadata,
  instructions: string,
): string {
  const lines = [
    '---',
    `name: ${formatYamlScalar(frontmatter.name)}`,
    `description: ${formatYamlScalar(frontmatter.description || STAGE_DEFAULT_DESC[frontmatter.stage] || frontmatter.name)}`,
    `slug: ${formatYamlScalar(frontmatter.slug)}`,
    `stage: ${formatYamlScalar(frontmatter.stage)}`,
  ]
  if (frontmatter.track) lines.push(`track: ${formatYamlScalar(frontmatter.track)}`)
  if (typeof frontmatter.version === 'number' && Number.isFinite(frontmatter.version)) {
    lines.push(`version: ${Math.round(frontmatter.version)}`)
  }
  if (frontmatter.executionMode) {
    lines.push(`executionMode: ${frontmatter.executionMode}`)
  }
  if (frontmatter.extra) {
    for (const [k, v] of Object.entries(frontmatter.extra)) {
      if (cleanText(k) && typeof v === 'string') {
        lines.push(`${k}: ${formatYamlScalar(v)}`)
      }
    }
  }
  lines.push('---', '')
  const trimmedBody = instructions.replace(/\r\n?/g, '\n').trim()
  return `${lines.join('\n')}${trimmedBody ? `\n${trimmedBody}\n` : ''}`
}

export function normalizeSkillPackageFiles(rawFiles: Record<string, string>): Record<string, string> {
  const entries = Object.entries(rawFiles || {})
  if (entries.length > MAX_SKILL_PACKAGE_FILES) {
    throw new Error(`Skill 包文件数不能超过 ${MAX_SKILL_PACKAGE_FILES} 个。`)
  }
  const out: Record<string, string> = {}
  const lowerSeen = new Map<string, string>()
  let totalChars = 0

  for (const [rawPath, rawContent] of entries) {
    if (typeof rawContent !== 'string') {
      throw new Error(`Skill 文件内容必须为 UTF-8 字符串：${rawPath}`)
    }
    if (rawContent.length > MAX_SKILL_FILE_CHARS) {
      throw new Error(`Skill 文件「${rawPath}」大小超过 ${MAX_SKILL_FILE_CHARS} 字符限制。`)
    }
    const relPath = normalizeSkillPackageRelativePath(rawPath)
    const lowered = relPath.toLowerCase()
    const prev = lowerSeen.get(lowered)
    if (prev && prev !== relPath) {
      throw new Error(`Skill 包存在大小写冲突的文件路径：${prev} 与 ${relPath}`)
    }
    lowerSeen.set(lowered, relPath)
    const content = rawContent.replace(/\r\n?/g, '\n')
    totalChars += content.length
    if (totalChars > MAX_SKILL_PACKAGE_TOTAL_CHARS) {
      throw new Error(`Skill 包总大小超过 ${MAX_SKILL_PACKAGE_TOTAL_CHARS} 字符限制。`)
    }
    out[relPath] = content
  }

  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => compareSkillPackagePaths(a, b)),
  )
}

export function parseSkillPackageInputPayload(raw: unknown): WorkflowSkillPackageInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('skillPackage 必须为包含 files 对象的 JSON 结构。')
  }
  const obj = raw as Record<string, unknown>
  if (!obj.files || typeof obj.files !== 'object' || Array.isArray(obj.files)) {
    throw new Error('skillPackage.files 必须为“相对路径 -> 文件内容”映射对象。')
  }
  const rawFiles: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj.files)) {
    if (typeof v !== 'string') {
      throw new Error(`skillPackage.files["${k}"] 内容必须为字符串。`)
    }
    rawFiles[k] = v
  }
  const files = normalizeSkillPackageFiles(rawFiles)
  if (!files[SKILL_MD_FILENAME]) {
    throw new Error('标准 Skill 目录必须包含根目录 SKILL.md 文件。')
  }
  const dirName = typeof obj.dirName === 'string' && obj.dirName.trim()
    ? obj.dirName.trim().slice(0, 128)
    : undefined
  return { ...(dirName ? { dirName } : {}), files }
}

export function compareSkillPackagePaths(a: string, b: string): number {
  const rank = (p: string): number => {
    if (p === SKILL_MD_FILENAME) return 0
    if (p.startsWith('references/')) return 1
    if (p.startsWith('assets/')) return 2
    if (p.startsWith('scripts/')) return 3
    return 4
  }
  const ra = rank(a)
  const rb = rank(b)
  if (ra !== rb) return ra - rb
  return a.localeCompare(b)
}

export function buildDefaultValidatorScript(stage: WorkflowStage): string {
  if (stage === 'script_analysis') {
    return `#!/usr/bin/env python3
"""S1 script_analysis artifact structural & dialogue integrity checker."""
import json
import sys


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    beats = payload.get("beats")
    if not isinstance(beats, list) or len(beats) == 0:
        errors.append("beats 必须为非空数组")
        beats = []
    for idx, beat in enumerate(beats):
        if not isinstance(beat, dict):
            errors.append(f"beats[{idx}] 必须为对象")
            continue
        lines = beat.get("dialogueLines")
        if isinstance(lines, list):
            for l_idx, line in enumerate(lines):
                if not isinstance(line, dict):
                    continue
                if not str(line.get("text") or "").strip():
                    errors.append(f"beats[{idx}].dialogueLines[{l_idx}] 缺少 text")
                delivery = str(line.get("delivery") or "dialogue")
                if delivery not in {"dialogue", "offscreen", "voiceover", "inner_monologue", "group"}:
                    warnings.append(f"beats[{idx}].dialogueLines[{l_idx}] 非标准 delivery={delivery}")
    return {"ok": len(errors) == 0, "beatCount": len(beats), "errors": errors, "warnings": warnings}


if __name__ == "__main__":
    raw = sys.stdin.read().strip() or "{}"
    data = json.loads(raw)
    result = validate(data if isinstance(data, dict) else {})
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)
`
  }

  if (stage === 'script_rewrite') {
    return `#!/usr/bin/env python3
"""S2 script_rewrite duration conservation & scene validator."""
import json
import sys


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    scenes = payload.get("scenes")
    if not isinstance(scenes, list) or len(scenes) == 0:
        errors.append("scenes 必须为非空数组")
        scenes = []
    total_sec = 0.0
    for idx, scene in enumerate(scenes):
        if not isinstance(scene, dict):
            errors.append(f"scenes[{idx}] 必须为对象")
            continue
        for req in ("sceneIndex", "location", "beat", "visualAction", "durationSec"):
            if scene.get(req) in (None, ""):
                errors.append(f"scenes[{idx}] 缺少 {req}")
        dur = scene.get("durationSec")
        if isinstance(dur, (int, float)) and dur > 0:
            total_sec += float(dur)
        else:
            errors.append(f"scenes[{idx}].durationSec 非法")
    return {
        "ok": len(errors) == 0,
        "sceneCount": len(scenes),
        "totalDurationSec": round(total_sec, 2),
        "errors": errors,
        "warnings": warnings,
    }


if __name__ == "__main__":
    raw = sys.stdin.read().strip() or "{}"
    data = json.loads(raw)
    result = validate(data if isinstance(data, dict) else {})
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)
`
  }

  if (stage === 'asset_extraction') {
    return `#!/usr/bin/env python3
"""S3 asset_extraction causality & imagePrompt length validator."""
import json
import sys


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    items = payload.get("items")
    if not isinstance(items, list) or len(items) == 0:
        errors.append("items 必须为非空数组")
        items = []
    seen_ids = {}
    names = []
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            errors.append(f"items[{idx}] 必须为对象")
            continue
        asset_id = str(item.get("id") or "").strip()
        name = str(item.get("name") or "").strip()
        kind = str(item.get("kind") or "").strip()
        prompt = str(item.get("imagePrompt") or "").strip()
        if not asset_id or not name or kind not in {"character", "location", "prop"}:
            errors.append(f"items[{idx}] 缺少有效 id/name/kind")
        if len(prompt) > 900:
            errors.append(f"{name or asset_id} imagePrompt 超过 900 字符 ({len(prompt)})")
        src_id = item.get("sourceAssetId")
        if src_id and src_id not in seen_ids:
            errors.append(f"{name or asset_id} 的 sourceAssetId={src_id} 必须指向排序在其前方的主体资产")
        if asset_id:
            seen_ids[asset_id] = idx
        if name:
            names.append(name)
    for a in names:
        for b in names:
            if a != b and len(a) >= 2 and a in b:
                warnings.append(f"资产名连续子串风险：「{a}」包含于「{b}」")
    return {"ok": len(errors) == 0, "itemCount": len(items), "errors": errors, "warnings": warnings}


if __name__ == "__main__":
    raw = sys.stdin.read().strip() or "{}"
    data = json.loads(raw)
    result = validate(data if isinstance(data, dict) else {})
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)
`
  }

  return `#!/usr/bin/env python3
"""S4 storyboard duration budget & continuity structure validator."""
import json
import re
import sys


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    shots = payload.get("shots")
    if not isinstance(shots, list) or len(shots) == 0:
        errors.append("shots 必须为非空数组")
        shots = []
    total_sec = 0.0
    for idx, shot in enumerate(shots):
        if not isinstance(shot, dict):
            errors.append(f"shots[{idx}] 必须为对象")
            continue
        dur = shot.get("durationSec")
        if isinstance(dur, (int, float)) and dur > 0:
            total_sec += float(dur)
        else:
            errors.append(f"shots[{idx}].durationSec 非法")
        vp = str(shot.get("videoPrompt") or "")
        if not vp.strip():
            errors.append(f"shots[{idx}] 缺少 videoPrompt")
            continue
        quoted = re.findall(r'["“][^"”]*["”]', vp)
        for q in quoted:
            if "@" in q:
                errors.append(f"shots[{idx}] 引号台词内禁止出现 @ 符号")
    return {
        "ok": len(errors) == 0,
        "shotCount": len(shots),
        "totalDurationSec": round(total_sec, 2),
        "errors": errors,
        "warnings": warnings,
    }


if __name__ == "__main__":
    raw = sys.stdin.read().strip() or "{}"
    data = json.loads(raw)
    result = validate(data if isinstance(data, dict) else {})
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)
`
}

function headingToFileSlug(heading: string, index: number): string {
  const cleaned = heading
    .replace(/^[#【\s]+/, '')
    .replace(/[】\s：:]+$/, '')
  const map: Array<[RegExp, string]> = [
    [/说话人|台词/, 'dialogue-and-speaker-rules'],
    [/视觉拆解|实体/, 'visual-extraction-rules'],
    [/输出契约|JSON/i, 'output-contract'],
    [/换皮|映射|强度/, 'reskin-and-intensity'],
    [/实拍|写法|示例|范例/, 'shootable-examples'],
    [/带货|过渡/, 'commerce-transition'],
    [/因果|阶段|主次/, 'causality-and-variants'],
    [/三视图|imagePrompt|生图/i, 'image-prompt-templates'],
    [/六段式|videoPrompt|防穿帮/i, 'six-section-continuity'],
    [/时长|守恒|拆镜|单镜/, 'pacing-and-duration'],
    [/资产|绑定|台词/, 'asset-binding-rules'],
  ]
  for (const [re, name] of map) {
    if (re.test(cleaned)) return `${String(index).padStart(2, '0')}-${name}`
  }
  const ascii = cleaned
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return `${String(index).padStart(2, '0')}-${ascii || 'section'}`
}

/**
 * Automatically decomposes a legacy monolithic `systemPrompt` + flat Skill config
 * into a clean standard Agent Skill package (`SKILL.md` + `references/` + `assets/` + `scripts/`).
 */
export function decomposeLegacySkillToPackage(skill: {
  slug: string
  name: string
  track?: string
  stage: WorkflowStage
  version?: number
  description?: string | null
  systemPrompt: string
  fewShotExamples?: WorkflowSkillFewShotExample[]
  outputSchema?: Record<string, unknown> | null
  qcRules?: WorkflowSkillQcRules | null
  modelPreferences?: WorkflowSkillModelPreferences | null
}): WorkflowSkillPackage {
  const rawPrompt = (skill.systemPrompt || '').replace(/\r\n?/g, '\n').trim()
  const dirName = normalizeSkillDirectoryName(undefined, skill.slug || 'custom-skill')
  const frontmatter: WorkflowSkillPackageMetadata = {
    name: cleanText(skill.name, 191) || dirName,
    description: cleanText(skill.description, 1000) || STAGE_DEFAULT_DESC[skill.stage] || dirName,
    slug: cleanText(skill.slug, 128) || dirName,
    stage: skill.stage,
    ...(skill.track ? { track: skill.track } : {}),
    ...(typeof skill.version === 'number' ? { version: skill.version } : {}),
    executionMode: 'auto',
  }

  // Split markdown top-level (## / 【...】) blocks to separate heavy reference/example blocks
  // while keeping concise core overview + progressive links inside SKILL.md.
  const files: Record<string, string> = {}
  const sections: Array<{ heading: string; body: string }> = []
  const lines = rawPrompt.split('\n')
  let introLines: string[] = []
  let currentHeading: string | null = null
  let currentLines: string[] = []
  let inFence = false

  for (const line of lines) {
    if (/^```/.test(line.trim())) inFence = !inFence
    const isTopHeading = !inFence && (/^##\s+/.test(line) || /^【[一二三四五六七八九十\d]+[、.．].+】/.test(line.trim()))
    if (isTopHeading) {
      if (currentHeading !== null) {
        sections.push({ heading: currentHeading, body: currentLines.join('\n').trim() })
      }
      currentHeading = line.trim()
      currentLines = []
    } else if (currentHeading === null) {
      introLines.push(line)
    } else {
      currentLines.push(line)
    }
  }
  if (currentHeading !== null) {
    sections.push({ heading: currentHeading, body: currentLines.join('\n').trim() })
  }

  const coreLines: string[] = []
  const introText = introLines.join('\n').trim()
  if (introText) coreLines.push(introText)

  let refIndex = 1
  const referenceLinks: string[] = []
  for (const sec of sections) {
    const cleanTitle = sec.heading.replace(/^#+\s*/, '')
    // Move heavy reference sections / verbose examples / large JSON schemas into references/ or assets/
    const isSchemaOrExample = /输出契约|范例|示例|Schema|模板/i.test(cleanTitle)
    const shouldOffload = sec.body.length > 420 || isSchemaOrExample
    if (shouldOffload && sec.body) {
      const baseSlug = headingToFileSlug(cleanTitle, refIndex)
      refIndex += 1
      const targetPath = isSchemaOrExample && sec.body.length > 500
        ? `assets/${baseSlug}.md`
        : `references/${baseSlug}.md`
      files[targetPath] = `# ${cleanTitle}\n\n${sec.body}\n`
      const preview = sec.body.split('\n').find((l) => cleanText(l).length > 0)?.slice(0, 72) || cleanTitle
      referenceLinks.push(`- \`${targetPath}\`: ${cleanTitle}（${preview}...）`)
      // Keep the compact section anchor + first rule line in SKILL.md so core invariants stay clear
      const firstLines = sec.body
        .split('\n')
        .filter((l) => l.trim() && !l.trim().startsWith('```'))
        .slice(0, 2)
        .map((l) => (l.length > 140 ? `${l.slice(0, 140)}…` : l))
        .join('\n')
      coreLines.push(`${sec.heading}\n${firstLines ? `${firstLines}\n` : ''}-> 详见 \`${targetPath}\``)
    } else {
      coreLines.push(`${sec.heading}\n${sec.body}`.trim())
    }
  }

  if (skill.outputSchema && Object.keys(skill.outputSchema).length > 0) {
    files['assets/output-schema.json'] = `${JSON.stringify(skill.outputSchema, null, 2)}\n`
  }
  if (skill.qcRules && Object.keys(skill.qcRules).length > 0) {
    files['assets/qc-rules.json'] = `${JSON.stringify(skill.qcRules, null, 2)}\n`
  }
  const examples = Array.isArray(skill.fewShotExamples) ? skill.fewShotExamples : []
  if (examples.length > 0) {
    files['assets/few-shot-examples.json'] = `${JSON.stringify(examples, null, 2)}\n`
    files['assets/few-shot-examples.md'] = `${examples.map((ex, i) => (
      `## 示例 ${i + 1}：${ex.title}\n\n### 输入\n\n${ex.input}\n\n### 期望输出\n\n${ex.output}`
    )).join('\n\n---\n\n')}\n`
  }

  files['scripts/validate.py'] = buildDefaultValidatorScript(skill.stage)

  if (referenceLinks.length > 0 || Object.keys(files).length > 0) {
    coreLines.push(
      '## Skill 目录与按需工具导航',
      '请先依据上方核心指令判断任务范围；遇到细节规则、标准模板、Schema 或需要校验输出 JSON 时，按需读取以下文件或执行验证脚本：',
      ...referenceLinks,
      ...(files['assets/output-schema.json'] ? ['- `assets/output-schema.json`: 输出 JSON Schema 约束'] : []),
      ...(files['assets/qc-rules.json'] ? ['- `assets/qc-rules.json`: 质检规则与自查清单'] : []),
      ...(files['assets/few-shot-examples.md'] ? [`- \`assets/few-shot-examples.md\`: 高质量 Few-Shot 范例（共 ${examples.length} 组）`] : []),
      '- `scripts/validate.py`: 阶段输出 JSON 结构与约束校验脚本（通过 `run_skill_script` 运行）',
    )
  }

  const instructions = coreLines.filter(Boolean).join('\n\n').trim() || rawPrompt || frontmatter.description
  const skillMd = serializeSkillMarkdown(frontmatter, instructions)
  files[SKILL_MD_FILENAME] = skillMd

  const normalizedFiles = normalizeSkillPackageFiles(files)
  return {
    dirName,
    frontmatter,
    instructions,
    skillMd: normalizedFiles[SKILL_MD_FILENAME],
    files: normalizedFiles,
  }
}

export function normalizeSkillPackage(
  rawPackage: WorkflowSkillPackageInput | WorkflowSkillPackage | null | undefined,
  defaults: {
    slug: string
    name: string
    track?: string
    stage: WorkflowStage
    version?: number
    description?: string | null
    systemPrompt?: string
    fewShotExamples?: WorkflowSkillFewShotExample[]
    outputSchema?: Record<string, unknown> | null
    qcRules?: WorkflowSkillQcRules | null
    modelPreferences?: WorkflowSkillModelPreferences | null
  },
): WorkflowSkillPackage {
  if (!rawPackage || !rawPackage.files || typeof rawPackage.files !== 'object' || Object.keys(rawPackage.files).length === 0) {
    return decomposeLegacySkillToPackage({
      ...defaults,
      systemPrompt: defaults.systemPrompt || '',
    })
  }

  const dirName = normalizeSkillDirectoryName(
    'dirName' in rawPackage ? rawPackage.dirName : undefined,
    defaults.slug || 'custom-skill',
  )
  const normalizedFiles = normalizeSkillPackageFiles(rawPackage.files)
  const existingSkillMd = normalizedFiles[SKILL_MD_FILENAME]

  if (existingSkillMd) {
    const parsed = parseSkillMarkdown(existingSkillMd, defaults)
    const parsedStage = parsed.frontmatter.stage
    const canonicalFrontmatter: WorkflowSkillPackageMetadata = {
      ...parsed.frontmatter,
      slug: parsed.frontmatter.slug || defaults.slug,
      stage: parsedStage || defaults.stage,
      ...(parsed.frontmatter.track ? { track: parsed.frontmatter.track } : defaults.track ? { track: defaults.track } : {}),
      ...(typeof parsed.frontmatter.version === 'number'
        ? { version: parsed.frontmatter.version }
        : typeof defaults.version === 'number'
          ? { version: defaults.version }
          : {}),
    }
    const instructions = parsed.instructions || cleanText(defaults.systemPrompt) || canonicalFrontmatter.description
    const skillMd = parsed.hasFrontmatter
      ? existingSkillMd
      : serializeSkillMarkdown(canonicalFrontmatter, instructions)
    normalizedFiles[SKILL_MD_FILENAME] = skillMd
    return {
      dirName,
      frontmatter: canonicalFrontmatter,
      instructions,
      skillMd,
      files: Object.fromEntries(
        Object.entries(normalizedFiles).sort(([a], [b]) => compareSkillPackagePaths(a, b)),
      ),
    }
  }

  // Synthesize missing SKILL.md using metadata + defaults.systemPrompt
  const fallbackMeta: WorkflowSkillPackageMetadata = {
    name: defaults.name || dirName,
    description: cleanText(defaults.description, 1000) || STAGE_DEFAULT_DESC[defaults.stage] || defaults.name,
    slug: defaults.slug || dirName,
    stage: defaults.stage,
    ...(defaults.track ? { track: defaults.track } : {}),
    ...(typeof defaults.version === 'number' ? { version: defaults.version } : {}),
  }
  const instructions = cleanText(defaults.systemPrompt) || fallbackMeta.description
  const skillMd = serializeSkillMarkdown(fallbackMeta, instructions)
  normalizedFiles[SKILL_MD_FILENAME] = skillMd
  return {
    dirName,
    frontmatter: fallbackMeta,
    instructions,
    skillMd,
    files: Object.fromEntries(
      Object.entries(normalizedFiles).sort(([a], [b]) => compareSkillPackagePaths(a, b)),
    ),
  }
}

export function resolveSkillPackage(
  skill: Pick<WorkflowSkillDTO, 'slug' | 'name' | 'stage' | 'systemPrompt'> & Partial<WorkflowSkillDTO>,
): WorkflowSkillPackage {
  if (skill.skillPackage && skill.skillPackage.files && Object.keys(skill.skillPackage.files).length > 0) {
    return normalizeSkillPackage(skill.skillPackage, skill)
  }
  return decomposeLegacySkillToPackage(skill)
}

/**
 * Strips volatile frontmatter version line when checking whether two Skill versions
 * share identical package content.
 */
export function normalizeSkillPackageFilesForCompare(files: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [relPath, content] of Object.entries(files)) {
    if (relPath === SKILL_MD_FILENAME) {
      out[relPath] = content.replace(/^---\n([\s\S]*?)\n---/, (_full, fm: string) => {
        const cleanedFm = fm
          .split('\n')
          .filter((line) => !/^version\s*:/.test(line.trim()))
          .join('\n')
        return `---\n${cleanedFm}\n---`
      })
    } else {
      out[relPath] = content
    }
  }
  return out
}

export function summarizeSkillFileLine(content: string): string {
  const lines = (content || '').replace(/\r\n?/g, '\n').split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed === '---' || trimmed === '"""' || trimmed.startsWith('#!')) continue
    if (/^(#|\/\/|\/\*|\*)/.test(trimmed)) {
      const stripped = trimmed.replace(/^(?:#+|\/\/+|\/\*+|\*+)\s*/, '').replace(/\*\/$/, '').trim()
      if (stripped && !/^type\s*:/.test(stripped)) return stripped.slice(0, 96)
      continue
    }
    if (/^[{\[]$/.test(trimmed)) continue
    return trimmed.slice(0, 96)
  }
  return ''
}

export function listSkillPackageEntries(pkg: WorkflowSkillPackage): WorkflowSkillPackageEntry[] {
  return Object.entries(pkg.files)
    .sort(([a], [b]) => compareSkillPackagePaths(a, b))
    .map(([filePath, content]) => ({
      path: filePath,
      category: classifySkillPackagePath(filePath),
      content,
      summary: summarizeSkillFileLine(content),
    }))
}

export function trySyncStructuredAssetsFromPackage(pkg: WorkflowSkillPackage): {
  outputSchema?: Record<string, unknown> | null
  qcRules?: WorkflowSkillQcRules | null
  fewShotExamples?: WorkflowSkillFewShotExample[]
} {
  const result: {
    outputSchema?: Record<string, unknown> | null
    qcRules?: WorkflowSkillQcRules | null
    fewShotExamples?: WorkflowSkillFewShotExample[]
  } = {}

  const schemaRaw = pkg.files['assets/output-schema.json']
  if (schemaRaw) {
    try {
      const parsed = JSON.parse(schemaRaw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        result.outputSchema = parsed as Record<string, unknown>
      }
    } catch {
      // Non-JSON edit keeps explicit field unchanged
    }
  }

  const qcRaw = pkg.files['assets/qc-rules.json']
  if (qcRaw) {
    try {
      const parsed = JSON.parse(qcRaw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        result.qcRules = parsed as WorkflowSkillQcRules
      }
    } catch {
      // Keep explicit qcRules
    }
  }

  const examplesRaw = pkg.files['assets/few-shot-examples.json']
  if (examplesRaw) {
    try {
      const parsed = JSON.parse(examplesRaw)
      if (Array.isArray(parsed)) {
        result.fewShotExamples = parsed
          .map((entry) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
            const rec = entry as Record<string, unknown>
            const title = cleanText(rec.title, 120)
            const input = typeof rec.input === 'string' ? rec.input.trim() : ''
            const output = typeof rec.output === 'string' ? rec.output.trim() : ''
            if (!title && !input && !output) return null
            return { title: title || '示例', input, output }
          })
          .filter((x): x is WorkflowSkillFewShotExample => Boolean(x))
          .slice(0, 10)
      }
    } catch {
      // Keep explicit fewShotExamples
    }
  }

  return result
}

/**
 * Checks whether a Skill carries non-trivial progressive files beyond synthesized defaults
 * or explicitly uses `progressive_tools` / custom `references/` / `assets/` / `scripts/`.
 */
export function hasProgressiveSkillResources(pkg: WorkflowSkillPackage): boolean {
  const paths = Object.keys(pkg.files)
  return paths.some((p) => (
    p !== SKILL_MD_FILENAME
    && p !== 'assets/qc-rules.json'
    && p !== 'assets/output-schema.json'
  ))
}

/**
 * Builds the LLM-facing system prompt using progressive disclosure:
 * - In `progressive_tools` mode: injects concise SKILL.md metadata + instructions + directory manifest
 *   with explicit tool instructions (`list_skill_files`, `read_skill_file`, `run_skill_script`), instead
 *   of dumping heavy reference essays/examples/schemas into every request.
 * - In `inline` mode (single-pass endpoints without tool loops, or when a skill has no extra files):
 *   renders concise SKILL.md instructions + essential QC checklist + compact reference/example digest.
 */
export function compileSkillSystemPromptForLlm(
  skill: Pick<
    WorkflowSkillDTO,
    'slug' | 'name' | 'track' | 'stage' | 'version' | 'description' | 'systemPrompt' | 'fewShotExamples' | 'outputSchema' | 'qcRules' | 'modelPreferences' | 'skillPackage'
  >,
  options: {
    mode?: 'progressive_tools' | 'inline'
    maxInlineReferenceChars?: number
  } = {},
): string {
  const pkg = resolveSkillPackage(skill)
  const mode = options.mode || 'inline'
  const entries = listSkillPackageEntries(pkg).filter((e) => e.path !== SKILL_MD_FILENAME)

  const header = [
    `# Skill: ${pkg.frontmatter.name} (${pkg.frontmatter.slug} · ${pkg.frontmatter.stage})`,
    pkg.frontmatter.description ? `定位：${pkg.frontmatter.description}` : '',
    '',
    pkg.instructions.trim() || skill.systemPrompt.trim(),
  ].filter((line) => line !== undefined && line !== null).join('\n').trim()

  const sections: string[] = [header]

  const checklist = Array.isArray(skill.qcRules?.checklist)
    ? skill.qcRules.checklist.map((entry) => cleanText(entry)).filter(Boolean)
    : []
  if (checklist.length > 0) {
    sections.push(`---\n质量自查清单（请在输出前逐项确认）：\n${checklist.map((item, idx) => `${idx + 1}. ${item}`).join('\n')}`)
  }

  if (mode === 'progressive_tools' && entries.length > 0) {
    const manifestLines = entries.map((e) => (
      `- \`${e.path}\` [${e.category}, ${e.content.length} chars]${e.summary ? ` — ${e.summary}` : ''}`
    ))
    sections.push([
      '---',
      `【Agent Skill 渐进式披露目录 (${pkg.dirName}/)】`,
      '为减少上下文冗余并保证规则精确，详细规范、参考模板、JSON Schema 与校验脚本已拆分为以下独立文件：',
      ...manifestLines,
      '',
      '可用工具（按需调用，不需全部读取）：',
      '- `read_skill_file({ path })`：按需读取 `references/` 深度规则、`assets/` 标准模板与范例；',
      '- `run_skill_script({ scriptPath, inputJson })`：在需要校验 JSON 结构、耗时守恒或引用一致性时运行 `scripts/` 校验脚本；',
      '- `list_skill_files({})`：查看目录清单。',
      skillMenuEnd,
    ].join('\n'))
    return sections.join('\n\n')
  }

  // Inline / fallback mode: append concise examples + compact key references (excluding scripts)
  const maxRefBudget = options.maxInlineReferenceChars ?? 16_000
  let usedChars = header.length
  const inlineRefs = entries.filter((e) => e.category === 'references')
  for (const ref of inlineRefs) {
    const alreadyReferenced = header.includes(ref.content.slice(0, 80))
    if (alreadyReferenced) continue
    if (usedChars + ref.content.length > maxRefBudget) break
    sections.push(`---\n[参考文档 ${ref.path}]\n${ref.content.trim()}`)
    usedChars += ref.content.length
  }

  if (skill.fewShotExamples && skill.fewShotExamples.length > 0) {
    const examplesBlock = skill.fewShotExamples
      .map((ex, idx) => `### 示例 ${idx + 1}：${ex.title}\n输入：${ex.input}\n输出：\n${ex.output}`)
      .join('\n\n')
    sections.push(`---\n参考高质量范例：\n${examplesBlock}`)
  }

  return sections.join('\n\n')
}
