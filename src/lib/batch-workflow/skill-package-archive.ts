import { deflateRawSync, inflateRawSync } from 'node:zlib'
import {
  classifySkillPackagePath,
  compareSkillPackagePaths,
  MAX_SKILL_PACKAGE_FILES,
  normalizeSkillPackage,
  normalizeSkillPackageFiles,
  normalizeSkillPackageRelativePath,
  parseSkillMarkdown,
  serializeSkillMarkdown,
  SKILL_MD_FILENAME,
} from './skill-package'
import { isTrustedSkillScript } from './skill-script-runner'
import {
  isWorkflowStage,
  stageUsesWorkflowSkill,
  WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
  type WorkflowSkillPackage,
  type WorkflowSkillPackageMetadata,
  type WorkflowStage,
} from './types'

export { MAX_SKILL_PACKAGE_FILES }

/** Maximum uploaded .zip archive size (2MB). */
export const MAX_SKILL_ARCHIVE_UPLOAD_BYTES = 2 * 1024 * 1024
/** Maximum uncompressed UTF-8 byte size for a single file inside a Skill package (512KB). */
export const MAX_SKILL_PACKAGE_FILE_BYTES = 512 * 1024
/** Maximum total uncompressed UTF-8 byte size across all files inside a Skill package (1.5MB). */
export const MAX_SKILL_PACKAGE_TOTAL_BYTES = 1536 * 1024

const ZIP_LOCAL_FILE_HEADER_SIG = 0x04034b50
const ZIP_CENTRAL_DIR_HEADER_SIG = 0x02014b50
const ZIP_EOCD_SIG = 0x06054b50
const ZIP_EOCD_MIN_BYTES = 22
const ZIP_MAX_COMMENT_BYTES = 0xffff
const ZIP_FLAG_ENCRYPTED = 0x0001
const ZIP_FLAG_UTF8 = 0x0800
const ZIP_METHOD_STORE = 0
const ZIP_METHOD_DEFLATE = 8
const ZIP_EXTRA_UNICODE_PATH_ID = 0x7075
const INFLATE_CHUNK_BYTES = 16 * 1024

const UNIX_S_IFMT = 0o170000
const UNIX_S_IFREG = 0o100000
const UNIX_S_IFDIR = 0o040000
const UNIX_S_IFLNK = 0o120000

const IGNORED_DIRECTORY_SEGMENTS = new Set([
  '__MACOSX',
  '.git',
  '__pycache__',
  'node_modules',
  '.pytest_cache',
])

export const UNTRUSTED_CUSTOM_SCRIPT_WARNING_PREFIX =
  '包含自定义可执行脚本：工作流自动运行时默认禁用未授信脚本执行，仅在手动确认试运行时可启用'

const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true })

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

export function computeCrc32(buf: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export interface SkillArchiveRawFileInput {
  relativePath: string
  content: Buffer | Uint8Array | string
}

export interface SkillPackageImportSummary {
  dirName: string
  fileCount: number
  totalBytes: number
  scriptPaths: string[]
  referencePaths: string[]
  assetPaths: string[]
  warnings: string[]
}

export type HydratedArchiveSkillPackage = WorkflowSkillPackage & {
  version: 1
  body: string
}

export interface ParsedSkillPackageResult {
  skillPackage: HydratedArchiveSkillPackage
  summary: SkillPackageImportSummary
  hasValidFrontmatterStage: boolean
  rawFrontmatterStage: string | null
}

export interface ParseSkillPackageOptions {
  archiveFileName?: string | null
  /** Explicit stage override from user/caller. */
  stage?: WorkflowStage | null
  /** Fallback stage when SKILL.md does not declare a valid S1-S4 stage. */
  fallbackStage?: WorkflowStage | null
  /** When true, throws an error if neither SKILL.md nor options provide a valid S1-S4 stage. */
  requireStage?: boolean
  name?: string | null
  description?: string | null
  track?: string | null
  slug?: string | null
  maxArchiveBytes?: number
  maxFileBytes?: number
  maxTotalBytes?: number
  maxFiles?: number
}

function stripZipExtension(fileName?: string | null): string {
  if (typeof fileName !== 'string') return ''
  return fileName.trim().replace(/\.zip$/i, '').trim()
}

function trySanitizeAsciiDirToken(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().slice(0, 128)
  if (!trimmed) return null
  const cleaned = trimmed
    .replace(/[\\/\0]+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  if (!cleaned || cleaned === '.' || cleaned === '..') return null
  return cleaned
}

export function sanitizeSkillDirName(
  rawDirName?: string | null,
  fallbackSlug?: string | null,
): string {
  return (
    trySanitizeAsciiDirToken(rawDirName)
    || trySanitizeAsciiDirToken(fallbackSlug)
    || 'custom-skill'
  )
}

/**
 * Validates raw archive or folder upload entry paths against Zip-Slip, absolute paths,
 * Windows drive prefixes, null bytes, control chars, and `..` traversal BEFORE any ignore filter.
 */
export function validateRawArchiveEntryPath(
  rawPath: string,
  options?: { allowTrailingSlash?: boolean },
): { cleanedPath: string; segments: string[]; isDirectory: boolean } {
  if (typeof rawPath !== 'string') {
    throw new Error('Skill 文件路径必须为字符串。')
  }
  if (rawPath.includes('\0')) {
    throw new Error(`Skill 包安全拦截：文件路径包含非法空字节（\\0）：${JSON.stringify(rawPath)}`)
  }
  if (/[\x00-\x1f\x7f]/.test(rawPath)) {
    throw new Error(`Skill 包安全拦截：文件路径包含非法控制字符：${JSON.stringify(rawPath)}`)
  }

  const trimmed = rawPath.trim()
  if (!trimmed) {
    throw new Error('Skill 包中包含空文件路径条目。')
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[a-zA-Z]:/.test(trimmed)) {
    throw new Error(`Skill 包安全拦截：禁止绝对路径或盘符越界路径「${rawPath}」。`)
  }

  const unified = trimmed.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!unified || unified.startsWith('/')) {
    throw new Error(`Skill 包安全拦截：非法的相对路径「${rawPath}」。`)
  }

  const isDirectory = unified.endsWith('/')
  if (isDirectory && !options?.allowTrailingSlash) {
    throw new Error(`Skill 包文件路径不能以目录斜杠结尾：「${rawPath}」。`)
  }

  const withoutTrailing = isDirectory ? unified.replace(/\/+$/, '') : unified
  if (!withoutTrailing) {
    throw new Error(`Skill 包安全拦截：非法的根目录路径「${rawPath}」。`)
  }
  if (withoutTrailing.length > 260) {
    throw new Error(`Skill 包文件路径过长（超过 260 字符）：「${rawPath}」。`)
  }

  const segments = withoutTrailing.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`Skill 包安全拦截：文件路径禁止包含上级目录跳转（..）或空段：「${rawPath}」。`)
    }
  }

  return {
    cleanedPath: segments.join('/'),
    segments,
    isDirectory,
  }
}

/**
 * Checks whether a validated POSIX path belongs to OS/VCS/cache clutter that should be auto-ignored.
 * Covers: `__MACOSX/**`, `.DS_Store`, `**\/._*`, `.git/**`, `__pycache__/**`, `*.pyc`, `node_modules/**`, `.pytest_cache/**`.
 */
export function isIgnoredSkillArchivePath(cleanedPosixPath: string): boolean {
  const segments = cleanedPosixPath.split('/').filter(Boolean)
  if (segments.length === 0) return true
  for (const seg of segments) {
    if (IGNORED_DIRECTORY_SEGMENTS.has(seg)) return true
  }
  const baseName = segments[segments.length - 1]!
  if (baseName === '.DS_Store') return true
  if (baseName.startsWith('._')) return true
  if (baseName.toLowerCase().endsWith('.pyc')) return true
  return false
}

export function decodeStrictUtf8Text(
  rawContent: Buffer | Uint8Array | string,
  displayPath: string,
  maxFileBytes: number = MAX_SKILL_PACKAGE_FILE_BYTES,
): { text: string; byteLength: number } {
  if (typeof rawContent === 'string') {
    if (rawContent.includes('\0')) {
      throw new Error(
        `Skill 文件「${displayPath}」包含空字节（\\0），疑似二进制内容，Skill 包仅支持 UTF-8 纯文本文件。`,
      )
    }
    const byteLength = Buffer.byteLength(rawContent, 'utf8')
    if (byteLength > maxFileBytes) {
      throw new Error(
        `Skill 文件「${displayPath}」大小（${byteLength} 字节）超过单文件上限（${maxFileBytes} 字节）。`,
      )
    }
    const strippedBom = rawContent.startsWith('\uFEFF') ? rawContent.slice(1) : rawContent
    return {
      text: strippedBom.replace(/\r\n?/g, '\n'),
      byteLength,
    }
  }

  if (!(rawContent instanceof Uint8Array)) {
    throw new Error(`Skill 文件「${displayPath}」内容格式无效，必须为二进制 Buffer 或字符串。`)
  }

  const byteLength = rawContent.byteLength
  if (byteLength > maxFileBytes) {
    throw new Error(
      `Skill 文件「${displayPath}」大小（${byteLength} 字节）超过单文件上限（${maxFileBytes} 字节）。`,
    )
  }
  if (rawContent.includes(0)) {
    throw new Error(
      `Skill 文件「${displayPath}」包含空字节（\\0），疑似二进制可执行文件或图片，Skill 包仅支持 UTF-8 纯文本文件。`,
    )
  }

  let decoded: string
  try {
    decoded = strictUtf8Decoder.decode(rawContent)
  } catch {
    throw new Error(
      `Skill 文件「${displayPath}」不是合法的 UTF-8 编码文本文件（可能为二进制文件或非 UTF-8 乱码）。`,
    )
  }

  if (decoded.includes('\0')) {
    throw new Error(
      `Skill 文件「${displayPath}」包含非法空字节（\\0），Skill 包仅支持 UTF-8 纯文本文件。`,
    )
  }

  const strippedBom = decoded.startsWith('\uFEFF') ? decoded.slice(1) : decoded
  return {
    text: strippedBom.replace(/\r\n?/g, '\n'),
    byteLength,
  }
}

function readRawFrontmatterField(rawSkillMd: string, keyName: string): string | null {
  const normalized = rawSkillMd.replace(/\r\n?/g, '\n')
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
  if (!match) return null
  for (const line of match[1]!.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || /^\s/.test(line)) continue
    const colonIdx = line.indexOf(':')
    if (colonIdx <= 0) continue
    const key = line.slice(0, colonIdx).trim()
    if (key !== keyName) continue
    const rawVal = line.slice(colonIdx + 1).trim()
    if (
      (rawVal.startsWith('"') && rawVal.endsWith('"'))
      || (rawVal.startsWith("'") && rawVal.endsWith("'"))
    ) {
      return rawVal.slice(1, -1).trim()
    }
    return rawVal
  }
  return null
}

function isValidSkillWorkflowStage(value: unknown): value is WorkflowStage {
  return isWorkflowStage(value) && stageUsesWorkflowSkill(value)
}

function formatIgnoredFilesWarning(ignoredPaths: readonly string[]): string {
  const preview = ignoredPaths.slice(0, 6).join(', ')
  const suffix = ignoredPaths.length > 6 ? ` 等共 ${ignoredPaths.length} 项` : ''
  return `已自动过滤忽略 ${ignoredPaths.length} 个系统或缓存冗余文件：${preview}${suffix}`
}

interface DecodedEntry {
  segments: string[]
  cleanedPath: string
  text: string
  byteLength: number
}

function finalizeDecodedSkillEntries(
  decodedEntries: ReadonlyArray<DecodedEntry>,
  ignoredPaths: ReadonlyArray<string>,
  options: ParseSkillPackageOptions = {},
): ParsedSkillPackageResult {
  const warnings: string[] = []
  if (ignoredPaths.length > 0) {
    warnings.push(formatIgnoredFilesWarning(ignoredPaths))
  }

  if (decodedEntries.length === 0) {
    throw new Error('Skill 包中没有有效文件，请确认包含根目录 SKILL.md。')
  }

  const maxFiles = options.maxFiles ?? MAX_SKILL_PACKAGE_FILES
  if (decodedEntries.length > maxFiles) {
    throw new Error(`Skill 包文件总数（${decodedEntries.length}）超过上限（最多 ${maxFiles} 个文件）。`)
  }

  // A browser folder selection can add another wrapper around the ZIP root.
  // Retain ordinary files and subdirectories under an existing package root.
  const roots = decodedEntries.filter(({ segments }) => segments.at(-1)?.toLowerCase() === 'skill.md')
  const candidates = roots.filter(({ segments }) => decodedEntries.every((entry) =>
    entry.segments.length >= segments.length && segments.slice(0, -1).every((part, i) => entry.segments[i] === part),
  ))
  if (!candidates.length && roots.length > 0) {
    const examples = roots.slice(0, 3).map(({ cleanedPath }) => cleanedPath).join('、')
    throw new Error(`所选目录包含多个包或包外文件，请直接选择一个 SKILL.md 所在的文件夹。找到：${examples}`)
  }
  const root = candidates[0]?.segments.slice(0, -1) ?? []
  const detectedTopDir = root.at(-1) ?? null
  if (root.length > 1) warnings.push(`已识别包根目录 ${root.join('/')}，移除外层目录。`)

  const rawFilesMap: Record<string, string> = {}
  const seenLowerPaths = new Map<string, string>()

  for (const entry of decodedEntries) {
    const relRaw = detectedTopDir
      ? entry.segments.slice(root.length).join('/')
      : entry.cleanedPath
    const normalizedRel = normalizeSkillPackageRelativePath(relRaw)
    const lowerKey = normalizedRel.toLowerCase()
    const existingPath = seenLowerPaths.get(lowerKey)
    if (existingPath) {
      throw new Error(`Skill 包存在重复或大小写冲突的文件路径：「${existingPath}」与「${normalizedRel}」。`)
    }
    seenLowerPaths.set(lowerKey, normalizedRel)
    rawFilesMap[normalizedRel] = entry.text
  }

  const rawSkillMd = rawFilesMap[SKILL_MD_FILENAME]
  if (typeof rawSkillMd !== 'string') {
    throw new Error('Skill 包缺少必需的根目录 SKILL.md 文件（标准目录结构须在根下包含 SKILL.md）。')
  }
  if (!rawSkillMd.trim()) {
    throw new Error('SKILL.md 文件内容不能为空，请提供合法的元数据与提示词指令。')
  }

  if (options.stage !== undefined && options.stage !== null && !isValidSkillWorkflowStage(options.stage)) {
    throw new Error(
      `指定的目标阶段（stage="${String(options.stage)}"）无效，必须为 script_analysis、script_rewrite、asset_extraction 或 storyboard 之一。`,
    )
  }
  if (
    options.fallbackStage !== undefined
    && options.fallbackStage !== null
    && !isValidSkillWorkflowStage(options.fallbackStage)
  ) {
    throw new Error(
      `指定的兜底阶段（fallbackStage="${String(options.fallbackStage)}"）无效，必须为 script_analysis、script_rewrite、asset_extraction 或 storyboard 之一。`,
    )
  }

  const rawFmStage = readRawFrontmatterField(rawSkillMd, 'stage')
  const validFmStage: WorkflowStage | null =
    rawFmStage && isValidSkillWorkflowStage(rawFmStage) ? rawFmStage : null

  let resolvedStage: WorkflowStage
  if (options.stage) {
    resolvedStage = options.stage
    if (rawFmStage && !validFmStage) {
      warnings.push(`SKILL.md 中的 stage="${rawFmStage}" 无效，已按指定阶段 ${resolvedStage} 覆盖。`)
    } else if (validFmStage && validFmStage !== resolvedStage) {
      warnings.push(`SKILL.md 声明的 stage (${validFmStage}) 已按指定目标阶段覆盖为 ${resolvedStage}。`)
    }
  } else if (validFmStage) {
    resolvedStage = validFmStage
  } else if (options.fallbackStage && isValidSkillWorkflowStage(options.fallbackStage)) {
    resolvedStage = options.fallbackStage
    if (rawFmStage) {
      warnings.push(`SKILL.md 中的 stage="${rawFmStage}" 无效，已按阶段 ${resolvedStage} 兜底解析。`)
    } else {
      warnings.push(`SKILL.md 未声明 stage 字段，已按阶段 ${resolvedStage} 兜底解析。`)
    }
  } else if (options.requireStage) {
    if (rawFmStage) {
      throw new Error(
        `SKILL.md 中的 stage「${rawFmStage}」无效，必须为 script_analysis、script_rewrite、asset_extraction 或 storyboard 之一。`,
      )
    }
    throw new Error(
      'SKILL.md 未声明合法的所属阶段（stage），请在 SKILL.md frontmatter 中填写 stage 或在上传时选择目标阶段。',
    )
  } else {
    resolvedStage = 'script_analysis'
    if (rawFmStage) {
      warnings.push(`SKILL.md 中的 stage="${rawFmStage}" 不是有效的 S1–S4 阶段，已暂按 ${resolvedStage} 预览解析。`)
    } else {
      warnings.push(`SKILL.md 未声明 stage 字段，已暂按默认阶段 ${resolvedStage} 预览解析。`)
    }
  }

  const preliminaryArchiveToken = trySanitizeAsciiDirToken(stripZipExtension(options.archiveFileName))
  const preliminarySlugFallback =
    trySanitizeAsciiDirToken(options.slug)
    || trySanitizeAsciiDirToken(detectedTopDir)
    || preliminaryArchiveToken
    || 'custom-skill'

  const preliminaryParsed = parseSkillMarkdown(rawSkillMd, {
    name: options.name?.trim() || detectedTopDir || stripZipExtension(options.archiveFileName) || preliminarySlugFallback,
    description: options.description ?? undefined,
    slug: preliminarySlugFallback,
    stage: resolvedStage,
    track: options.track?.trim() || WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
  })

  if (!preliminaryParsed.instructions.trim()) {
    throw new Error('SKILL.md 缺少正文指令内容，请在 YAML frontmatter 下方编写有效的 Skill 提示词指令。')
  }

  const rawFmSlug = readRawFrontmatterField(rawSkillMd, 'slug')
  const rawFmName = readRawFrontmatterField(rawSkillMd, 'name')

  const derivedDirName =
    trySanitizeAsciiDirToken(detectedTopDir)
    || preliminaryArchiveToken
    || trySanitizeAsciiDirToken(options.slug)
    || trySanitizeAsciiDirToken(rawFmSlug)
    || trySanitizeAsciiDirToken(options.name)
    || trySanitizeAsciiDirToken(rawFmName)
    || 'custom-skill'

  const effectiveSlug =
    options.slug?.trim()
    || (rawFmSlug ? rawFmSlug.trim().slice(0, 128) : '')
    || derivedDirName
  const effectiveName =
    options.name?.trim()
    || (rawFmName ? rawFmName.trim().slice(0, 191) : '')
    || preliminaryParsed.frontmatter.name
    || derivedDirName
  const effectiveDescription =
    options.description !== undefined && options.description !== null && options.description.trim() !== ''
      ? options.description.trim().slice(0, 1000)
      : preliminaryParsed.frontmatter.description
  const effectiveTrack =
    options.track?.trim()
    || preliminaryParsed.frontmatter.track
    || WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE

  const normalizedFiles = normalizeSkillPackageFiles(rawFilesMap)
  const needsFrontmatterRewrite =
    !preliminaryParsed.hasFrontmatter
    || Boolean(rawFmStage && !validFmStage)
    || Boolean(validFmStage && options.stage && validFmStage !== resolvedStage)
    || Boolean(options.name?.trim() && options.name.trim() !== rawFmName)
    || Boolean(options.description?.trim())
    || Boolean(options.track?.trim() && options.track.trim() !== preliminaryParsed.frontmatter.track)

  if (needsFrontmatterRewrite) {
    const mergedFrontmatter: WorkflowSkillPackageMetadata = {
      ...preliminaryParsed.frontmatter,
      name: effectiveName,
      description: effectiveDescription,
      slug: effectiveSlug,
      stage: resolvedStage,
      track: effectiveTrack,
    }
    const original = rawSkillMd.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
    if (!original) {
      normalizedFiles[SKILL_MD_FILENAME] = serializeSkillMarkdown(mergedFrontmatter, preliminaryParsed.instructions)
    } else {
      // Patch only the overridden platform fields. Preserve the package's own YAML,
      // including extension keys, lists, comments and nested metadata.
      const changes: Record<string, string> = { stage: resolvedStage, slug: effectiveSlug }
      if (options.name?.trim()) changes.name = effectiveName
      if (options.description?.trim()) changes.description = effectiveDescription
      if (options.track?.trim()) changes.track = effectiveTrack
      const lines = original[1].split(/\r?\n/)
      for (const [key,value] of Object.entries(changes)) {
        const start = lines.findIndex(line => line.startsWith(key + ':'))
        const next = `${key}: ${JSON.stringify(value)}`
        if (start < 0) lines.push(next)
        else {
          let end = start + 1
          while (end < lines.length && /^\s/.test(lines[end])) end++
          lines.splice(start, end - start, next)
        }
      }
      normalizedFiles[SKILL_MD_FILENAME] = `---\n${lines.join('\n')}\n---\n${rawSkillMd.slice(original[0].length)}`
    }
  }

  const normalizedPkg = normalizeSkillPackage(
    {
      dirName: derivedDirName,
      files: normalizedFiles,
    },
    {
      slug: effectiveSlug,
      name: effectiveName,
      track: effectiveTrack,
      stage: resolvedStage,
      version: preliminaryParsed.frontmatter.version ?? 1,
      description: effectiveDescription,
      systemPrompt: preliminaryParsed.instructions,
    },
  )

  const finalFrontmatter: WorkflowSkillPackageMetadata = {
    ...normalizedPkg.frontmatter,
    name: effectiveName,
    description: effectiveDescription,
    slug: effectiveSlug,
    stage: resolvedStage,
    track: effectiveTrack,
  }

  const fileKeys = Object.keys(normalizedPkg.files)
  const scriptPaths = fileKeys.filter((p) => classifySkillPackagePath(p) === 'scripts')
  const referencePaths = fileKeys.filter((p) => classifySkillPackagePath(p) === 'references')
  const assetPaths = fileKeys.filter((p) => classifySkillPackagePath(p) === 'assets')

  const untrustedScripts = scriptPaths.filter((scriptPath) => {
    const content = normalizedPkg.files[scriptPath]
    return typeof content === 'string' && !isTrustedSkillScript(content)
  })
  if (untrustedScripts.length > 0) {
    warnings.push(
      `${UNTRUSTED_CUSTOM_SCRIPT_WARNING_PREFIX}（${untrustedScripts.join(', ')}）`,
    )
  }

  const totalBytes = Object.values(normalizedPkg.files).reduce(
    (sum, text) => sum + Buffer.byteLength(text, 'utf8'),
    0,
  )

  const hydratedPkg: HydratedArchiveSkillPackage = {
    version: 1,
    dirName: derivedDirName,
    frontmatter: finalFrontmatter,
    instructions: normalizedPkg.instructions,
    body: normalizedPkg.instructions,
    skillMd: normalizedPkg.skillMd,
    files: normalizedPkg.files,
  }

  return {
    skillPackage: hydratedPkg,
    summary: {
      dirName: derivedDirName,
      fileCount: fileKeys.length,
      totalBytes,
      scriptPaths,
      referencePaths,
      assetPaths,
      warnings: Array.from(new Set(warnings)),
    },
    hasValidFrontmatterStage: validFmStage !== null,
    rawFrontmatterStage: rawFmStage,
  }
}

/**
 * Parses a browser folder upload (`Array<{ relativePath, content }>`) into a validated `WorkflowSkillPackage`.
 */
export function parseSkillPackageFileEntries(
  entries: ReadonlyArray<SkillArchiveRawFileInput>,
  options: ParseSkillPackageOptions = {},
): ParsedSkillPackageResult {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('上传的 Skill 文件夹为空，未找到任何文件。')
  }

  const maxFileBytes = options.maxFileBytes ?? MAX_SKILL_PACKAGE_FILE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? MAX_SKILL_PACKAGE_TOTAL_BYTES
  const maxFiles = options.maxFiles ?? MAX_SKILL_PACKAGE_FILES

  const ignoredPaths: string[] = []
  const decodedEntries: DecodedEntry[] = []
  let cumulativeBytes = 0

  for (const item of entries) {
    if (!item || typeof item !== 'object') {
      throw new Error('无效的上传文件条目。')
    }
    const { cleanedPath, segments, isDirectory } = validateRawArchiveEntryPath(item.relativePath, {
      allowTrailingSlash: true,
    })
    if (isDirectory) continue

    if (isIgnoredSkillArchivePath(cleanedPath)) {
      ignoredPaths.push(cleanedPath)
      continue
    }

    if (decodedEntries.length + 1 > maxFiles) {
      throw new Error(`Skill 包文件总数超过上限（最多 ${maxFiles} 个文件）。`)
    }

    const { text, byteLength } = decodeStrictUtf8Text(item.content, cleanedPath, maxFileBytes)
    cumulativeBytes += byteLength
    if (cumulativeBytes > maxTotalBytes) {
      throw new Error(
        `Skill 包文件总大小超过安全上限（最多 ${Math.round(maxTotalBytes / 1024)}KB）。`,
      )
    }

    decodedEntries.push({
      segments,
      cleanedPath,
      text,
      byteLength,
    })
  }

  return finalizeDecodedSkillEntries(decodedEntries, ignoredPaths, options)
}

function findZipEocdOffset(buf: Buffer): number {
  if (buf.length < ZIP_EOCD_MIN_BYTES) {
    throw new Error('无效的 .zip 压缩包：文件体积过小或已损坏。')
  }
  const minOffset = Math.max(0, buf.length - ZIP_EOCD_MIN_BYTES - ZIP_MAX_COMMENT_BYTES)
  for (let offset = buf.length - ZIP_EOCD_MIN_BYTES; offset >= minOffset; offset -= 1) {
    if (buf.readUInt32LE(offset) === ZIP_EOCD_SIG) {
      const commentLen = buf.readUInt16LE(offset + 20)
      if (offset + ZIP_EOCD_MIN_BYTES + commentLen === buf.length) {
        return offset
      }
    }
  }
  throw new Error('无效的 .zip 压缩包：未找到合法的 ZIP 目录尾标识（EOCD）。')
}

function decodeZipEntryFileName(rawNameBytes: Buffer, extraBytes: Buffer): string {
  // Support Info-ZIP Unicode Path Extra Field (0x7075) when present and CRC matches.
  let pos = 0
  while (pos + 4 <= extraBytes.length) {
    const headerId = extraBytes.readUInt16LE(pos)
    const dataSize = extraBytes.readUInt16LE(pos + 2)
    const blockStart = pos + 4
    const blockEnd = blockStart + dataSize
    if (blockEnd > extraBytes.length) break
    if (headerId === ZIP_EXTRA_UNICODE_PATH_ID && dataSize >= 5) {
      const version = extraBytes[blockStart]
      const nameCrc = extraBytes.readUInt32LE(blockStart + 1)
      if (version === 1 && computeCrc32(rawNameBytes) === nameCrc) {
        try {
          return strictUtf8Decoder.decode(extraBytes.subarray(blockStart + 5, blockEnd))
        } catch {
          throw new Error('无效的 .zip 压缩包：Unicode 扩展文件名不是合法的 UTF-8 编码。')
        }
      }
    }
    pos = blockEnd
  }

  try {
    return strictUtf8Decoder.decode(rawNameBytes)
  } catch {
    throw new Error('无效的 .zip 压缩包：包含非 UTF-8 编码文件名，请使用 UTF-8 文件名重新打包。')
  }
}

function inflateBoundedDeflateStream(
  compressedSlice: Buffer,
  entryName: string,
  maxFileBytes: number,
  remainingTotalBytes: number,
  maxTotalBytes: number,
): Buffer {
  const effectiveBudget = Math.min(maxFileBytes, Math.max(0, remainingTotalBytes))
  try {
    const inflated = inflateRawSync(compressedSlice, {
      chunkSize: INFLATE_CHUNK_BYTES,
      maxOutputLength: Math.max(1, effectiveBudget + 1),
    })
    if (inflated.byteLength > maxFileBytes) {
      throw new Error(
        `Skill 文件「${entryName}」解压后大小超过单文件上限（${Math.round(maxFileBytes / 1024)}KB）。`,
      )
    }
    if (inflated.byteLength > remainingTotalBytes) {
      throw new Error(
        `Skill 包解压后总字节数超过安全上限（${Math.round(maxTotalBytes / 1024)}KB），已触发防压缩炸弹保护。`,
      )
    }
    return inflated
  } catch (err) {
    const errCode = err && typeof err === 'object' ? (err as { code?: string }).code : undefined
    if (err instanceof RangeError || errCode === 'ERR_BUFFER_TOO_LARGE') {
      if (remainingTotalBytes < maxFileBytes) {
        throw new Error(
          `Skill 包解压后总字节数超过安全上限（${Math.round(maxTotalBytes / 1024)}KB），已拦截疑似 Zip-Bomb 压缩包。`,
        )
      }
      throw new Error(
        `Skill 文件「${entryName}」解压后大小超过单文件上限（${Math.round(maxFileBytes / 1024)}KB），已拦截疑似 Zip-Bomb 条目。`,
      )
    }
    if (err instanceof Error && err.message.startsWith('Skill ')) {
      throw err
    }
    throw new Error(
      `损坏的 .zip 压缩包：文件「${entryName}」Deflate 解压失败（${err instanceof Error ? err.message : '未知错误'}）。`,
    )
  }
}

/**
 * Parses a `.zip` archive binary buffer (Store method=0 & Deflate method=8) with strict
 * Zip-Slip, symlink, Zip-Bomb streaming byte budget, CRC-32, and UTF-8 validations.
 */
export function parseSkillPackageZipArchive(
  zipInput: Buffer | Uint8Array,
  options: ParseSkillPackageOptions = {},
): ParsedSkillPackageResult {
  if (!(zipInput instanceof Uint8Array)) {
    throw new Error('上传的 .zip 数据必须为二进制 Buffer。')
  }
  const maxArchiveBytes = options.maxArchiveBytes ?? MAX_SKILL_ARCHIVE_UPLOAD_BYTES
  if (zipInput.byteLength === 0) {
    throw new Error('上传的 .zip 压缩包为空。')
  }
  if (zipInput.byteLength > maxArchiveBytes) {
    throw new Error(
      `上传的 .zip 压缩包大小（${zipInput.byteLength} 字节）超过 ${Math.round(maxArchiveBytes / (1024 * 1024))}MB 上限。`,
    )
  }

  const maxFileBytes = options.maxFileBytes ?? MAX_SKILL_PACKAGE_FILE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? MAX_SKILL_PACKAGE_TOTAL_BYTES
  const maxFiles = options.maxFiles ?? MAX_SKILL_PACKAGE_FILES

  const buf = Buffer.isBuffer(zipInput)
    ? zipInput
    : Buffer.from(zipInput.buffer, zipInput.byteOffset, zipInput.byteLength)

  const eocdOffset = findZipEocdOffset(buf)
  const diskNumber = buf.readUInt16LE(eocdOffset + 4)
  const cdStartDisk = buf.readUInt16LE(eocdOffset + 6)
  const diskEntries = buf.readUInt16LE(eocdOffset + 8)
  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)

  if (
    diskNumber !== 0
    || cdStartDisk !== 0
    || diskEntries !== totalEntries
    || totalEntries === 0xffff
    || cdSize === 0xffffffff
    || cdOffset === 0xffffffff
  ) {
    throw new Error('不支持分卷或超大 ZIP64 格式的 .zip 压缩包。')
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('损坏的 .zip 压缩包：中央目录（Central Directory）偏移越界。')
  }
  // Guard against maliciously thousands of dummy entries in Central Directory
  if (totalEntries > maxFiles * 8 + 256) {
    throw new Error(`压缩包内条目总数过多（${totalEntries} 项），超过安全扫描上限。`)
  }

  const ignoredPaths: string[] = []
  const decodedEntries: DecodedEntry[] = []
  let cumulativeUncompressedBytes = 0
  let cursor = cdOffset

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new Error('损坏的 .zip 压缩包：中央目录条目被截断。')
    }
    const sig = buf.readUInt32LE(cursor)
    if (sig !== ZIP_CENTRAL_DIR_HEADER_SIG) {
      throw new Error('损坏的 .zip 压缩包：中央目录条目标识不合法。')
    }

    const flags = buf.readUInt16LE(cursor + 8)
    const compressionMethod = buf.readUInt16LE(cursor + 10)
    const expectedCrc32 = buf.readUInt32LE(cursor + 16)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const declaredUncompressedSize = buf.readUInt32LE(cursor + 24)
    const fileNameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const externalAttrs = buf.readUInt32LE(cursor + 38)
    const localHeaderOffset = buf.readUInt32LE(cursor + 42)

    const entryEnd = cursor + 46 + fileNameLen + extraLen + commentLen
    if (entryEnd > cdOffset + cdSize) {
      throw new Error('损坏的 .zip 压缩包：中央目录文件名或扩展字段越界。')
    }

    const rawNameBytes = buf.subarray(cursor + 46, cursor + 46 + fileNameLen)
    const extraBytes = buf.subarray(cursor + 46 + fileNameLen, cursor + 46 + fileNameLen + extraLen)
    cursor = entryEnd

    if ((flags & ZIP_FLAG_ENCRYPTED) !== 0) {
      throw new Error('不支持加密的 .zip 压缩包，请上传未加密的标准压缩包。')
    }

    const rawEntryName = decodeZipEntryFileName(rawNameBytes, extraBytes)

    // 1. Validate path traversal / absolute path / null byte on ALL entries (including dirs & symlinks)
    const { cleanedPath, segments, isDirectory: hasTrailingSlash } = validateRawArchiveEntryPath(
      rawEntryName,
      { allowTrailingSlash: true },
    )

    // 2. Reject symbolic links & special UNIX device/FIFO/socket modes immediately
    const unixMode = (externalAttrs >>> 16) & 0xffff
    const unixFileType = unixMode & UNIX_S_IFMT
    if (unixFileType === UNIX_S_IFLNK) {
      throw new Error(`Skill 包安全拦截：禁止包含符号链接（symlink）条目「${rawEntryName}」。`)
    }
    if (unixFileType !== 0 && unixFileType !== UNIX_S_IFREG && unixFileType !== UNIX_S_IFDIR) {
      throw new Error(`Skill 包安全拦截：不支持特殊设备或管道文件条目「${rawEntryName}」。`)
    }

    const isDirEntry =
      hasTrailingSlash
      || unixFileType === UNIX_S_IFDIR
      || ((externalAttrs & 0x10) !== 0 && compressedSize === 0 && declaredUncompressedSize === 0)
    if (isDirEntry) {
      continue
    }

    // 3. Filter OS/VCS/cache garbage files before decompressing payload
    if (isIgnoredSkillArchivePath(cleanedPath)) {
      ignoredPaths.push(cleanedPath)
      continue
    }

    // 4. Enforce file count limit before decompressing
    if (decodedEntries.length + 1 > maxFiles) {
      throw new Error(`Skill 包有效文件总数超过上限（最多 ${maxFiles} 个文件）。`)
    }

    if (compressionMethod !== ZIP_METHOD_STORE && compressionMethod !== ZIP_METHOD_DEFLATE) {
      throw new Error(
        `不支持的 ZIP 压缩算法（method=${compressionMethod}，文件「${cleanedPath}」），仅支持 Store(0) 与 Deflate(8)。`,
      )
    }

    // 5. Locate & validate Local File Header
    if (localHeaderOffset + 30 > cdOffset) {
      throw new Error(`损坏的 .zip 压缩包：文件「${cleanedPath}」本地文件头偏移越界。`)
    }
    if (buf.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_FILE_HEADER_SIG) {
      throw new Error(`损坏的 .zip 压缩包：文件「${cleanedPath}」缺少合法的本地文件头标识。`)
    }
    const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const lfhNameBytes = buf.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + lfhNameLen)
    if (lfhNameBytes.length !== rawNameBytes.length || !lfhNameBytes.equals(rawNameBytes)) {
      throw new Error(`损坏或伪造的 .zip 压缩包：文件「${cleanedPath}」本地文件头与中央目录文件名不一致。`)
    }

    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataStart < 0 || dataEnd > cdOffset || dataEnd > buf.length) {
      throw new Error(`损坏的 .zip 压缩包：文件「${cleanedPath}」压缩数据区越界。`)
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd)
    const remainingBudget = maxTotalBytes - cumulativeUncompressedBytes

    let uncompressedBuf: Buffer
    if (compressionMethod === ZIP_METHOD_STORE) {
      if (compressedSlice.byteLength > maxFileBytes) {
        throw new Error(
          `Skill 文件「${cleanedPath}」大小超过单文件上限（${Math.round(maxFileBytes / 1024)}KB）。`,
        )
      }
      if (compressedSlice.byteLength > remainingBudget) {
        throw new Error(
          `Skill 包解压后总字节数超过安全上限（${Math.round(maxTotalBytes / 1024)}KB）。`,
        )
      }
      uncompressedBuf = compressedSlice
    } else {
      uncompressedBuf = inflateBoundedDeflateStream(
        compressedSlice,
        cleanedPath,
        maxFileBytes,
        remainingBudget,
        maxTotalBytes,
      )
    }

    if (uncompressedBuf.byteLength !== declaredUncompressedSize) {
      throw new Error(
        `损坏或伪造的 .zip 压缩包：文件「${cleanedPath}」实际解压字节数（${uncompressedBuf.byteLength}）与头部声明（${declaredUncompressedSize}）不一致。`,
      )
    }
    const actualCrc32 = computeCrc32(uncompressedBuf)
    if (actualCrc32 !== expectedCrc32) {
      throw new Error(`损坏的 .zip 压缩包：文件「${cleanedPath}」CRC32 校验失败。`)
    }

    cumulativeUncompressedBytes += uncompressedBuf.byteLength
    const { text, byteLength } = decodeStrictUtf8Text(uncompressedBuf, cleanedPath, maxFileBytes)

    decodedEntries.push({
      segments,
      cleanedPath,
      text,
      byteLength,
    })
  }

  return finalizeDecodedSkillEntries(decodedEntries, ignoredPaths, options)
}

/**
 * Builds a standard `.zip` binary Buffer with all files placed under `<dirName>/<relPath>`.
 */
export function buildSkillPackageZipArchive(
  pkg: {
    dirName?: string | null
    frontmatter?: Partial<WorkflowSkillPackageMetadata> | null
    files: Record<string, string>
  },
  options?: { compression?: 'auto' | 'store' | 'deflate' },
): Buffer {
  const normalizedFiles = normalizeSkillPackageFiles(pkg.files)
  if (!normalizedFiles[SKILL_MD_FILENAME]) {
    throw new Error('导出的 Skill 包必须包含 SKILL.md 文件。')
  }

  const rootDir = sanitizeSkillDirName(pkg.dirName, pkg.frontmatter?.slug || 'custom-skill')
  const sortedEntries = Object.entries(normalizedFiles).sort(([a], [b]) => compareSkillPackagePaths(a, b))
  const compressionMode = options?.compression ?? 'auto'

  // Deterministic MS-DOS timestamp: 2026-01-01 00:00:00
  const dosTime = 0
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1

  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let localOffset = 0

  for (const [relPath, content] of sortedEntries) {
    const zipEntryPath = `${rootDir}/${relPath}`
    const nameBytes = Buffer.from(zipEntryPath, 'utf8')
    const rawBytes = Buffer.from(content, 'utf8')
    const crc = computeCrc32(rawBytes)

    let method = ZIP_METHOD_STORE
    let payloadBytes: Buffer = rawBytes

    if (compressionMode === 'deflate') {
      method = ZIP_METHOD_DEFLATE
      payloadBytes = deflateRawSync(rawBytes, { level: 6 })
    } else if (compressionMode === 'auto' && rawBytes.byteLength > 0) {
      const deflated = deflateRawSync(rawBytes, { level: 6 })
      if (deflated.byteLength < rawBytes.byteLength) {
        method = ZIP_METHOD_DEFLATE
        payloadBytes = deflated
      }
    }

    const isExecutableScript =
      relPath.startsWith('scripts/') && /\.(?:py|mjs|js|sh)$/i.test(relPath)
    const unixPerms = isExecutableScript ? 0o100755 : 0o100644
    const externalAttrs = ((unixPerms & 0xffff) << 16) >>> 0

    const localHeader = Buffer.alloc(30 + nameBytes.byteLength)
    localHeader.writeUInt32LE(ZIP_LOCAL_FILE_HEADER_SIG, 0)
    localHeader.writeUInt16LE(20, 4) // version needed: 2.0
    localHeader.writeUInt16LE(ZIP_FLAG_UTF8, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(payloadBytes.byteLength, 18)
    localHeader.writeUInt32LE(rawBytes.byteLength, 22)
    localHeader.writeUInt16LE(nameBytes.byteLength, 26)
    localHeader.writeUInt16LE(0, 28)
    nameBytes.copy(localHeader, 30)

    localChunks.push(localHeader, payloadBytes)

    const centralHeader = Buffer.alloc(46 + nameBytes.byteLength)
    centralHeader.writeUInt32LE(ZIP_CENTRAL_DIR_HEADER_SIG, 0)
    centralHeader.writeUInt16LE((3 << 8) | 20, 4) // UNIX (3), spec 2.0
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(ZIP_FLAG_UTF8, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(payloadBytes.byteLength, 20)
    centralHeader.writeUInt32LE(rawBytes.byteLength, 24)
    centralHeader.writeUInt16LE(nameBytes.byteLength, 28)
    centralHeader.writeUInt16LE(0, 30) // extra length
    centralHeader.writeUInt16LE(0, 32) // comment length
    centralHeader.writeUInt16LE(0, 34) // disk number start
    centralHeader.writeUInt16LE(0, 36) // internal file attributes
    centralHeader.writeUInt32LE(externalAttrs, 38)
    centralHeader.writeUInt32LE(localOffset, 42)
    nameBytes.copy(centralHeader, 46)

    centralChunks.push(centralHeader)
    localOffset += localHeader.byteLength + payloadBytes.byteLength
  }

  const centralDirBuffer = Buffer.concat(centralChunks)
  const entryCount = sortedEntries.length

  const eocd = Buffer.alloc(ZIP_EOCD_MIN_BYTES)
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entryCount, 8)
  eocd.writeUInt16LE(entryCount, 10)
  eocd.writeUInt32LE(centralDirBuffer.byteLength, 12)
  eocd.writeUInt32LE(localOffset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localChunks, centralDirBuffer, eocd])
}

/**
 * Formats an RFC 5987 compliant `Content-Disposition` attachment header for `<dirName>.zip`.
 */
export function buildZipContentDisposition(
  rawDirName: string | undefined | null,
  fallbackSlug?: string | null,
  utf8DisplayName?: string | null,
): string {
  const asciiBase = sanitizeSkillDirName(rawDirName, fallbackSlug || 'skill-package')
  const asciiFileName = `${asciiBase}.zip`
  const utf8BaseRaw = (utf8DisplayName || rawDirName || asciiBase)
    .replace(/[\\/\0\r\n"]+/g, '-')
    .trim()
  const utf8FileName = `${utf8BaseRaw || asciiBase}.zip`
  const rfc5987Encoded = encodeURIComponent(utf8FileName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="${asciiFileName}"; filename*=UTF-8''${rfc5987Encoded}`
}
