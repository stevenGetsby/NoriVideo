'use client'

import React, { useRef, useState } from 'react'
import { AppIcon } from '@/components/ui/icons'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import {
  MAX_SKILL_PACKAGE_FILES,
  normalizeSkillDirectoryName,
  parseSkillMarkdown,
  SKILL_MD_FILENAME,
} from '@/lib/batch-workflow/skill-package'
import type {
  WorkflowSkillDTO,
  WorkflowSkillPackage,
  WorkflowSkillPackageMetadata,
  WorkflowStage,
} from '@/lib/batch-workflow/types'

export type SkillPackageImportMode = 'parse' | 'create' | 'update'

export interface SkillPackageImportSummary {
  dirName: string
  fileCount: number
  totalBytes: number
  scriptPaths: string[]
  referencePaths: string[]
  assetPaths: string[]
  warnings: string[]
}

export interface SkillPackageImportResult {
  mode: SkillPackageImportMode
  skillPackage: WorkflowSkillPackage
  summary: SkillPackageImportSummary
  skill?: WorkflowSkillDTO | null
}

export interface SkillFolderEntryFile {
  file: File
  relativePath: string
}

export interface SkillPackageUploadControlProps {
  mode: SkillPackageImportMode
  stage?: WorkflowStage
  skillId?: string | null
  name?: string
  description?: string
  track?: string
  disabled?: boolean
  compact?: boolean
  bindToStage?: boolean
  onImported: (result: SkillPackageImportResult) => void | Promise<void>
  onClose?: () => void
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void
}

export const MAX_SKILL_ZIP_ARCHIVE_BYTES = 2 * 1024 * 1024
export const MAX_SKILL_SINGLE_FILE_BYTES = 512 * 1024
export const MAX_SKILL_FOLDER_TOTAL_BYTES = 2 * 1024 * 1024
const MAX_TRAVERSED_ENTRIES = 600

const IGNORED_DIRECTORY_NAMES = new Set([
  '__MACOSX',
  '.git',
  'node_modules',
  '__pycache__',
  '.pytest_cache',
])

interface FileSystemEntryLike {
  isFile: boolean
  isDirectory: boolean
  name: string
  fullPath?: string
}

interface FileSystemFileEntryLike extends FileSystemEntryLike {
  isFile: true
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (error: unknown) => void,
  ) => void
}

interface FileSystemDirectoryReaderLike {
  readEntries: (
    successCallback: (entries: FileSystemEntryLike[]) => void,
    errorCallback?: (error: unknown) => void,
  ) => void
}

interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  isDirectory: true
  createReader: () => FileSystemDirectoryReaderLike
}

export function formatSkillPackageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function isZipArchiveFile(file: Pick<File, 'name' | 'type'>): boolean {
  const lowerName = (file.name || '').trim().toLowerCase()
  if (lowerName.endsWith('.zip')) return true
  const mime = (file.type || '').toLowerCase()
  return mime === 'application/zip' || mime === 'application/x-zip-compressed'
}

export function isClientIgnoredJunkPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/').trim().replace(/^\/+/, '')
  if (!normalized) return true
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length === 0) return true
  for (const seg of segments) {
    if (IGNORED_DIRECTORY_NAMES.has(seg)) return true
    if (seg === '.DS_Store' || seg.startsWith('._')) return true
  }
  const leaf = segments[segments.length - 1]
  if (leaf.toLowerCase().endsWith('.pyc')) return true
  return false
}

export function parseContentDispositionFilename(
  contentDisposition: string | null,
  fallbackDirName = 'skill-package',
): string {
  const safeBase = normalizeSkillDirectoryName(fallbackDirName, 'skill-package')
  if (contentDisposition) {
    const utf8Match = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;\s]+)/i)
    if (utf8Match?.[1]) {
      try {
        const decoded = decodeURIComponent(utf8Match[1]).replace(/^["']|["']$/g, '').replace(/[\\/]+/g, '-')
        if (decoded) return decoded.toLowerCase().endsWith('.zip') ? decoded : `${decoded}.zip`
      } catch {
        // Fall through to standard filename parameter
      }
    }
    const plainMatch = contentDisposition.match(/filename\s*=\s*(?:"([^"]+)"|([^;\s]+))/i)
    const rawCandidate = (plainMatch?.[1] || plainMatch?.[2] || '').trim().replace(/[\\/]+/g, '-')
    if (rawCandidate) {
      return rawCandidate.toLowerCase().endsWith('.zip') ? rawCandidate : `${rawCandidate}.zip`
    }
  }
  return `${safeBase}.zip`
}

export async function exportSkillPackageZip(params: {
  skillId: string
  fallbackDirName?: string
}): Promise<{ fileName: string; byteLength: number }> {
  const res = await apiFetch(
    `/api/batch-workflow/skills/${encodeURIComponent(params.skillId)}/export-package`,
    { method: 'GET' },
  )
  if (!res.ok) {
    throw new Error(await readApiErrorMessage(res, '导出 Skill 压缩包失败'))
  }
  const fileName = parseContentDispositionFilename(
    res.headers.get('Content-Disposition'),
    params.fallbackDirName || 'skill-package',
  )
  const blob = await res.blob()
  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blobUrl = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = blobUrl
    anchor.download = fileName
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(blobUrl)
      }
    }, 0)
  }
  return { fileName, byteLength: blob.size }
}

function readFileFromEntry(entry: FileSystemFileEntryLike): Promise<File> {
  return new Promise<File>((resolve, reject) => {
    entry.file(resolve, (err) => reject(err instanceof Error ? err : new Error(`读取文件「${entry.name}」失败`)))
  })
}

function readDirectoryBatch(reader: FileSystemDirectoryReaderLike): Promise<FileSystemEntryLike[]> {
  return new Promise<FileSystemEntryLike[]>((resolve, reject) => {
    reader.readEntries(
      (entries) => resolve(entries || []),
      (err) => reject(err instanceof Error ? err : new Error('读取文件夹内容失败')),
    )
  })
}

async function readAllDirectoryEntries(dirEntry: FileSystemDirectoryEntryLike): Promise<FileSystemEntryLike[]> {
  const reader = dirEntry.createReader()
  const all: FileSystemEntryLike[] = []
  while (true) {
    const batch = await readDirectoryBatch(reader)
    if (batch.length === 0) break
    all.push(...batch)
    if (all.length > MAX_TRAVERSED_ENTRIES) {
      throw new Error('所选目录层级或文件数量过多，请确认拖入的是单个 Skill 目录（如 my-skill/）。')
    }
  }
  return all
}

async function collectEntriesFromFileSystemTree(
  entries: FileSystemEntryLike[],
  parentPrefix = '',
  out: SkillFolderEntryFile[] = [],
): Promise<SkillFolderEntryFile[]> {
  for (const entry of entries) {
    if (out.length > MAX_TRAVERSED_ENTRIES) {
      throw new Error('所选目录文件数量过多，请仅选择单个 Skill 文件夹（如 my-skill/）。')
    }
    if (entry.isDirectory) {
      if (IGNORED_DIRECTORY_NAMES.has(entry.name)) continue
      const nextPrefix = parentPrefix ? `${parentPrefix}/${entry.name}` : entry.name
      const children = await readAllDirectoryEntries(entry as FileSystemDirectoryEntryLike)
      await collectEntriesFromFileSystemTree(children, nextPrefix, out)
    } else if (entry.isFile) {
      const relativePath = parentPrefix
        ? `${parentPrefix}/${entry.name}`
        : (entry.fullPath ? entry.fullPath.replace(/^\/+/, '') : entry.name)
      if (isClientIgnoredJunkPath(relativePath)) continue
      const file = await readFileFromEntry(entry as FileSystemFileEntryLike)
      out.push({ file, relativePath })
    }
  }
  return out
}

export type CollectedUploadSource =
  | { kind: 'archive'; archive: File; label: string }
  | { kind: 'folder'; entries: SkillFolderEntryFile[]; label: string }

/**
 * Synchronously snapshots `DataTransfer` items/entries before awaiting async directory readers
 * (browsers clear `DataTransferItemList` as soon as the synchronous drop handler yields).
 */
export function snapshotDataTransferDrop(dataTransfer: DataTransfer | null | undefined): {
  rootEntries: FileSystemEntryLike[]
  fallbackFiles: File[]
} {
  const fallbackFiles = Array.from(dataTransfer?.files ?? [])
  const rawItems = Array.from(dataTransfer?.items ?? [])
  const rootEntries: FileSystemEntryLike[] = []
  for (const item of rawItems) {
    if (item.kind && item.kind !== 'file') continue
    const getter = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntryLike | null }).webkitGetAsEntry
    if (typeof getter === 'function') {
      const entry = getter.call(item)
      if (entry) rootEntries.push(entry)
    }
  }
  return { rootEntries, fallbackFiles }
}

export async function resolveDroppedUploadSource(snapshot: {
  rootEntries: FileSystemEntryLike[]
  fallbackFiles: File[]
}): Promise<CollectedUploadSource> {
  const { rootEntries, fallbackFiles } = snapshot

  if (rootEntries.length === 1 && rootEntries[0].isFile && /\.zip$/i.test(rootEntries[0].name.trim())) {
    const zipFile =
      fallbackFiles.length === 1 && isZipArchiveFile(fallbackFiles[0])
        ? fallbackFiles[0]
        : await readFileFromEntry(rootEntries[0] as FileSystemFileEntryLike)
    return { kind: 'archive', archive: zipFile, label: zipFile.name }
  }

  if (rootEntries.length > 0) {
    const collected = await collectEntriesFromFileSystemTree(rootEntries)
    if (
      collected.length === 1
      && rootEntries.length === 1
      && !rootEntries[0].isDirectory
      && isZipArchiveFile(collected[0].file)
    ) {
      return { kind: 'archive', archive: collected[0].file, label: collected[0].file.name }
    }
    const dirLabel = rootEntries[0]?.isDirectory
      ? `${rootEntries[0].name}/`
      : `${collected.length} 个文件`
    return { kind: 'folder', entries: collected, label: dirLabel }
  }

  if (fallbackFiles.length === 1 && isZipArchiveFile(fallbackFiles[0])) {
    return { kind: 'archive', archive: fallbackFiles[0], label: fallbackFiles[0].name }
  }

  const entries: SkillFolderEntryFile[] = []
  for (const file of fallbackFiles) {
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    if (isClientIgnoredJunkPath(rawRel)) continue
    entries.push({ file, relativePath: rawRel.replace(/\\/g, '/') })
  }
  const firstSeg = entries[0]?.relativePath.split('/')[0]
  const label = entries.length > 0 && entries[0].relativePath.includes('/') && firstSeg
    ? `${firstSeg}/`
    : `${entries.length} 个文件`
  return { kind: 'folder', entries, label }
}

export function validateUploadSourceBeforeSend(source: CollectedUploadSource): string | null {
  if (source.kind === 'archive') {
    if (source.archive.size <= 0) {
      return `所选压缩包「${source.archive.name}」为空文件，请检查后重新选择。`
    }
    if (source.archive.size > MAX_SKILL_ZIP_ARCHIVE_BYTES) {
      return `压缩包「${source.archive.name}」体积（${formatSkillPackageBytes(source.archive.size)}）超过 2MB 上限，请移除无关大文件或二进制资源后重试。`
    }
    return null
  }

  if (source.entries.length === 0) {
    return '未检测到有效的 Skill 文件，请选择包含 SKILL.md 的标准文件夹或 .zip 压缩包。'
  }
  if (source.entries.length > MAX_SKILL_PACKAGE_FILES) {
    return `所选目录包含 ${source.entries.length} 个有效文件，超过单包上限（${MAX_SKILL_PACKAGE_FILES} 个），请确认仅选择单个 Skill 文件夹（如 my-skill/）。`
  }

  let totalBytes = 0
  for (const item of source.entries) {
    if (item.file.size > MAX_SKILL_SINGLE_FILE_BYTES) {
      return `文件「${item.relativePath}」体积过大（${formatSkillPackageBytes(item.file.size)}，单文件上限 512KB），标准 Skill 包仅支持 UTF-8 文本指令、参考文档与轻量脚本。`
    }
    totalBytes += item.file.size
  }

  if (totalBytes > MAX_SKILL_FOLDER_TOTAL_BYTES) {
    return `所选文件夹总体积（${formatSkillPackageBytes(totalBytes)}）超过 2MB 上限，请移除无关二进制文件后重试。`
  }

  return null
}

function normalizeImportApiResponse(
  rawPayload: {
    mode?: SkillPackageImportMode
    skillPackage?: Partial<WorkflowSkillPackage> & { body?: string }
    summary?: Partial<SkillPackageImportSummary>
    skill?: WorkflowSkillDTO | null
  },
  fallbackContext: {
    mode: SkillPackageImportMode
    stage?: WorkflowStage
    name?: string
    description?: string
    track?: string
  },
): SkillPackageImportResult {
  const rawPkg = rawPayload.skillPackage
  const files: Record<string, string> =
    rawPkg?.files && typeof rawPkg.files === 'object' && !Array.isArray(rawPkg.files)
      ? { ...rawPkg.files }
      : {}
  const dirName = rawPkg?.dirName || rawPayload.summary?.dirName || 'custom-skill'
  const skillMd = typeof rawPkg?.skillMd === 'string' ? rawPkg.skillMd : (files[SKILL_MD_FILENAME] || '')
  const parsedFallback = parseSkillMarkdown(skillMd, {
    name: fallbackContext.name || dirName,
    description: fallbackContext.description || '',
    slug: dirName,
    stage: fallbackContext.stage || 'script_rewrite',
    track: fallbackContext.track,
  })
  const frontmatter: WorkflowSkillPackageMetadata = {
    ...parsedFallback.frontmatter,
    ...(rawPkg?.frontmatter || {}),
    name: rawPkg?.frontmatter?.name || parsedFallback.frontmatter.name,
    description: rawPkg?.frontmatter?.description ?? parsedFallback.frontmatter.description,
    slug: rawPkg?.frontmatter?.slug || parsedFallback.frontmatter.slug,
    stage: (rawPkg?.frontmatter?.stage as WorkflowStage) || parsedFallback.frontmatter.stage,
  }
  const instructions =
    typeof rawPkg?.instructions === 'string'
      ? rawPkg.instructions
      : typeof rawPkg?.body === 'string'
        ? rawPkg.body
        : parsedFallback.instructions

  const allPaths = Object.keys(files)
  const summary: SkillPackageImportSummary = {
    dirName: rawPayload.summary?.dirName || dirName,
    fileCount: typeof rawPayload.summary?.fileCount === 'number' ? rawPayload.summary.fileCount : allPaths.length,
    totalBytes:
      typeof rawPayload.summary?.totalBytes === 'number'
        ? rawPayload.summary.totalBytes
        : allPaths.reduce((sum, key) => sum + new TextEncoder().encode(files[key] || '').byteLength, 0),
    scriptPaths: Array.isArray(rawPayload.summary?.scriptPaths)
      ? rawPayload.summary!.scriptPaths
      : allPaths.filter((p) => p.startsWith('scripts/')),
    referencePaths: Array.isArray(rawPayload.summary?.referencePaths)
      ? rawPayload.summary!.referencePaths
      : allPaths.filter((p) => p.startsWith('references/')),
    assetPaths: Array.isArray(rawPayload.summary?.assetPaths)
      ? rawPayload.summary!.assetPaths
      : allPaths.filter((p) => p.startsWith('assets/')),
    warnings: Array.isArray(rawPayload.summary?.warnings) ? rawPayload.summary!.warnings : [],
  }

  return {
    mode: rawPayload.mode || fallbackContext.mode,
    skillPackage: {
      dirName,
      frontmatter,
      instructions,
      skillMd,
      files,
    },
    summary,
    skill: rawPayload.skill ?? null,
  }
}

export function SkillPackageImportSummaryBanner({
  summary,
  title,
  onDismiss,
}: {
  summary: SkillPackageImportSummary
  title?: string
  onDismiss?: () => void
}) {
  return (
    <div className="flex flex-col gap-2" data-testid="wf-skill-pkg-import-summary">
      <div className="wf-studio-notice is-info">
        <AppIcon name="badgeCheck" className="h-4 w-4 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <strong>{title || `已解析标准 Skill 包「${summary.dirName}/」`}</strong>
            <span className="wf-badge is-accent wf-mono">{summary.dirName}/</span>
            <span className="wf-badge is-success wf-num">{summary.fileCount} 个文件</span>
            <span className="wf-badge is-muted wf-num">{formatSkillPackageBytes(summary.totalBytes)}</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-1 text-xs">
            <span>SKILL.md <strong>1</strong></span>
            <span aria-hidden="true">·</span>
            <span>脚本 (<code>scripts/</code>) <strong className="wf-num">{summary.scriptPaths.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>参考文档 (<code>references/</code>) <strong className="wf-num">{summary.referencePaths.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>资源模板 (<code>assets/</code>) <strong className="wf-num">{summary.assetPaths.length}</strong></span>
          </div>
        </div>
        {onDismiss ? (
          <button
            type="button"
            className="wf-btn wf-btn-icon wf-btn-xs wf-btn-ghost"
            onClick={onDismiss}
            aria-label="关闭导入摘要"
          >
            <AppIcon name="close" className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {summary.warnings.length > 0 ? (
        <div className="wf-studio-notice is-warning" role="status" data-testid="wf-skill-pkg-import-warnings">
          <AppIcon name="alert" className="h-4 w-4 shrink-0" />
          <div className="flex-1 min-w-0">
            <strong>导入提示与安全提醒（{summary.warnings.length} 项）</strong>
            <ul className="list-disc pl-4 mt-1 space-y-0.5 text-xs">
              {summary.warnings.map((warn, idx) => (
                <li key={idx}>{warn}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  )
}

const DIRECTORY_INPUT_EXTRA_PROPS = {
  webkitdirectory: '',
  directory: '',
} as unknown as React.InputHTMLAttributes<HTMLInputElement>

export function SkillPackageUploadControl({
  mode,
  stage,
  skillId,
  name,
  description,
  track,
  disabled = false,
  compact = false,
  bindToStage = false,
  onImported,
  onClose,
  onNotify,
}: SkillPackageUploadControlProps) {
  const zipInputRef = useRef<HTMLInputElement | null>(null)
  const dirInputRef = useRef<HTMLInputElement | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [uploadingLabel, setUploadingLabel] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [lastSummary, setLastSummary] = useState<SkillPackageImportSummary | null>(null)

  const busy = uploadingLabel !== null
  const locked = disabled || busy

  const reportError = (msg: string) => {
    setErrorMessage(msg)
    onNotify?.(msg, 'error')
  }

  const submitUploadSource = async (source: CollectedUploadSource) => {
    if (locked) return
    const preflightError = validateUploadSourceBeforeSend(source)
    if (preflightError) {
      reportError(preflightError)
      return
    }

    setErrorMessage(null)
    setUploadingLabel(source.label)
    try {
      const formData = new FormData()
      formData.append('mode', mode)
      if (stage) formData.append('stage', stage)
      if (stage && bindToStage) formData.append('requireStageMatch', 'true')
      if (skillId) formData.append('skillId', skillId)
      if (name?.trim()) formData.append('name', name.trim())
      if (description?.trim()) formData.append('description', description.trim())
      if (track?.trim()) formData.append('track', track.trim())

      if (source.kind === 'archive') {
        formData.append('archive', source.archive)
      } else {
        for (const entry of source.entries) {
          formData.append('files', entry.file)
          formData.append('paths', entry.relativePath)
        }
      }

      // Do NOT set Content-Type header manually; fetch attaches multipart/form-data boundary automatically.
      const res = await apiFetch('/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: formData,
      })
      if (!res.ok) {
        throw new Error(await readApiErrorMessage(res, '解析或导入 Skill 包失败'))
      }
      const rawJson = (await res.json()) as {
        mode?: SkillPackageImportMode
        skillPackage?: Partial<WorkflowSkillPackage> & { body?: string }
        summary?: Partial<SkillPackageImportSummary>
        skill?: WorkflowSkillDTO | null
      }
      const normalizedResult = normalizeImportApiResponse(rawJson, {
        mode,
        stage,
        name,
        description,
        track,
      })
      setLastSummary(normalizedResult.summary)
      await onImported(normalizedResult)
    } catch (err) {
      reportError(err instanceof Error ? err.message : '导入 Skill 包失败')
    } finally {
      setUploadingLabel(null)
    }
  }

  const handleZipInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || locked) return
    if (!isZipArchiveFile(file)) {
      reportError('请选择标准 .zip 格式的 Skill 压缩包，或改用「选择本地文件夹」上传。')
      return
    }
    void submitUploadSource({ kind: 'archive', archive: file, label: file.name })
  }

  const handleDirectoryInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    // FileList may be live. Copy it before clearing the input for repeat uploads.
    const rawFiles = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (locked) return
    if (rawFiles.length === 0) {
      reportError('所选文件夹为空，请选择包含 SKILL.md 的标准 Skill 目录。')
      return
    }
    const entries: SkillFolderEntryFile[] = []
    for (const file of rawFiles) {
      const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
      if (isClientIgnoredJunkPath(rawRel)) continue
      entries.push({ file, relativePath: rawRel.replace(/\\/g, '/') })
    }
    const firstRoot = entries[0]?.relativePath.split('/')[0]
    const label = firstRoot && entries[0]?.relativePath.includes('/')
      ? `${firstRoot}/`
      : `${entries.length} 个文件`
    void submitUploadSource({ kind: 'folder', entries, label })
  }

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setDragOver(false)
    if (locked) return
    const snapshot = snapshotDataTransferDrop(event.dataTransfer)
    void (async () => {
      try {
        const source = await resolveDroppedUploadSource(snapshot)
        await submitUploadSource(source)
      } catch (err) {
        reportError(err instanceof Error ? err.message : '读取拖入的文件夹失败')
      }
    })()
  }

  const actionTitle =
    mode === 'create'
      ? bindToStage ? '上传并应用到本步（不触发生成）' : '上传标准 Skill 包（自动解析并创建入库）'
      : mode === 'update'
        ? '上传标准 Skill 包（覆盖更新当前自定义 Skill）'
        : '导入标准 Skill 包到编辑器（预览与微调后保存）'

  return (
    <div className="wf-card p-3 flex flex-col gap-2.5" data-testid="wf-skill-pkg-upload-control">
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        className="hidden"
        hidden
        data-testid="wf-skill-pkg-zip-input"
        onChange={handleZipInputChange}
      />
      <input
        ref={dirInputRef}
        type="file"
        multiple
        {...DIRECTORY_INPUT_EXTRA_PROPS}
        className="hidden"
        hidden
        data-testid="wf-skill-pkg-dir-input"
        onChange={handleDirectoryInputChange}
      />

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <AppIcon name="folderOpen" className="h-4 w-4 text-[var(--fos-primary-text)]" />
          <strong className="text-xs" style={{ color: 'var(--fos-text-1)' }}>{actionTitle}</strong>
        </div>
        {onClose ? (
          <button
            type="button"
            className="wf-btn wf-btn-xs wf-btn-ghost"
            disabled={busy}
            onClick={onClose}
          >
            <AppIcon name="close" className="h-3 w-3" />
            <span>收起</span>
          </button>
        ) : null}
      </div>

      {/* Drag & Drop Zone + Dual Picker Triggers */}
      <div
        data-testid="wf-skill-pkg-dropzone"
        data-dragover={dragOver ? 'true' : 'false'}
        onDragEnter={(event) => {
          event.preventDefault()
          if (!locked) setDragOver(true)
        }}
        onDragOver={(event) => {
          event.preventDefault()
          if (!locked) setDragOver(true)
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
          setDragOver(false)
        }}
        onDrop={handleDrop}
        className="rounded-lg p-3.5 flex flex-col items-center justify-center gap-2 text-center transition-colors"
        style={{
          border: dragOver
            ? '1.5px dashed var(--fos-primary)'
            : '1px dashed var(--fos-border-strong)',
          background: dragOver
            ? 'color-mix(in srgb, var(--fos-primary) 10%, var(--fos-bg-1))'
            : 'var(--fos-bg-1)',
          color: 'var(--fos-text-2)',
        }}
      >
        {busy ? (
          <div className="flex items-center gap-2 py-2" role="status" aria-live="polite">
            <span className="wf-spinner" style={{ width: 16, height: 16 }} />
            <span className="text-xs font-medium" style={{ color: 'var(--fos-text-1)' }}>
              正在上传并校验 Skill 包（{uploadingLabel}）…
            </span>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--fos-text-1)' }}>
              <AppIcon name="cloudUpload" className="h-4 w-4 text-[var(--fos-primary-text)]" />
              <span>
                {dragOver
                  ? '松开鼠标即可导入 .zip 压缩包或整个 Skill 文件夹'
                  : '将 my-skill.zip 或本地 my-skill/ 文件夹直接拖拽到此处'}
              </span>
            </div>
            <div className="flex items-center justify-center gap-2 flex-wrap mt-0.5">
              <button
                type="button"
                className="wf-btn wf-btn-sm wf-btn-primary"
                data-testid="wf-skill-pkg-pick-dir"
                disabled={locked}
                onClick={() => dirInputRef.current?.click()}
              >
                <AppIcon name="folderOpen" className="h-3.5 w-3.5" />
                <span>选择本地 Skill 文件夹</span>
              </button>
              <button
                type="button"
                className="wf-btn wf-btn-sm wf-btn-stage"
                data-testid="wf-skill-pkg-pick-zip"
                disabled={locked}
                onClick={() => zipInputRef.current?.click()}
              >
                <AppIcon name="upload" className="h-3.5 w-3.5" />
                <span>选择 .zip 技能包</span>
              </button>
            </div>
            <span className="wf-field-hint">
              无需手动打包压缩，可直接选中本地 <code>my-skill/</code> 目录整包上传（上限 2MB · UTF-8 文本）
            </span>
          </>
        )}
      </div>

      {/* Standard Agent Skill Directory Spec Hint */}
      <div
        className="rounded-lg px-3 py-2 text-xs flex flex-col gap-1"
        style={{
          background: 'var(--fos-fill-soft)',
          border: '1px solid var(--fos-border-soft)',
          color: 'var(--fos-text-2)',
        }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="font-medium" style={{ color: 'var(--fos-text-1)' }}>标准目录结构规范</span>
          <span className="wf-field-hint">自动过滤 .DS_Store / __MACOSX / __pycache__</span>
        </div>
        {compact ? (
          <div className="wf-mono text-[11px]" style={{ color: 'var(--fos-text-2)' }}>
            my-skill/ ├── SKILL.md（必需） ├── scripts/ ├── references/ └── assets/
          </div>
        ) : (
          <pre
            className="wf-mono text-[11px] leading-relaxed m-0 whitespace-pre-wrap"
            style={{ color: 'var(--fos-text-2)' }}
          >
            {'my-skill/\n├── SKILL.md        # 必需：YAML 元数据 (name/stage/description) + 核心指令\n├── scripts/        # 可选：可执行校验或计算脚本 (.py / .mjs / .js)\n├── references/     # 可选：按需渐进加载的领域细则文档\n└── assets/         # 可选：输出 Schema、模板与 Few-Shot 范例'}
          </pre>
        )}
      </div>

      {errorMessage ? (
        <div className="wf-skill-error" role="alert" data-testid="wf-skill-pkg-upload-error">
          <AppIcon name="alert" className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">{errorMessage}</span>
          <button
            type="button"
            className="wf-btn wf-btn-xs wf-btn-ghost"
            onClick={() => setErrorMessage(null)}
            aria-label="清除上传错误"
          >
            <AppIcon name="close" className="h-3 w-3" />
          </button>
        </div>
      ) : null}

      {lastSummary ? (
        <SkillPackageImportSummaryBanner
          summary={lastSummary}
          onDismiss={() => setLastSummary(null)}
        />
      ) : null}
    </div>
  )
}
