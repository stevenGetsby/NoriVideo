import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth, type AuthSession } from '@/lib/api-auth'
import { hasAccountPermissions, isManagementRole, normalizeAccountRole } from '@/lib/account/permissions'
import { getWorkspaceActor } from '@/lib/collaboration/access'
import { prisma } from '@/lib/prisma'
import {
  getBuiltinWorkflowSkillById,
  getBuiltinWorkflowSkillBySlug,
  isBuiltinSkillId,
  isStaticBuiltinSkillSlug,
} from '@/lib/batch-workflow/builtin-presets'
import {
  createWorkflowSkill,
  publishWorkflowSkillVersion,
} from '@/lib/batch-workflow/service'
import {
  isIgnoredSkillArchivePath,
  MAX_SKILL_ARCHIVE_UPLOAD_BYTES,
  MAX_SKILL_PACKAGE_FILE_BYTES,
  parseSkillPackageFileEntries,
  parseSkillPackageZipArchive,
  sanitizeSkillDirName,
  validateRawArchiveEntryPath,
  type HydratedArchiveSkillPackage,
  type ParseSkillPackageOptions,
  type ParsedSkillPackageResult,
  type SkillArchiveRawFileInput,
} from '@/lib/batch-workflow/skill-package-archive'
import {
  isWorkflowStage,
  stageUsesWorkflowSkill,
  type WorkflowSkillPackage,
  type WorkflowStage,
} from '@/lib/batch-workflow/types'

type ImportPackageMode = 'parse' | 'create' | 'update'

interface UploadBlobLike {
  size: number
  name?: string
  webkitRelativePath?: string
  arrayBuffer: () => Promise<ArrayBuffer>
}

function isUploadBlob(value: unknown): value is UploadBlobLike {
  return Boolean(
    value
      && typeof value === 'object'
      && typeof (value as UploadBlobLike).arrayBuffer === 'function'
      && typeof (value as UploadBlobLike).size === 'number',
  )
}

function isWorkflowAdmin(session: AuthSession): boolean {
  const role = normalizeAccountRole(session.user.role)
  return isManagementRole(role) && hasAccountPermissions(session.user, ['admin'])
}

function assertWorkflowAdmin(session: AuthSession): void {
  if (!isWorkflowAdmin(session)) {
    throw new ApiError('FORBIDDEN', {
      message: '仅管理员可执行 Skill 包导入与管理操作。',
    })
  }
}

function cleanOptionalFormString(
  value: FormDataEntryValue | null,
  fieldLabel: string,
  maxLen = 191,
): string | undefined {
  if (value === null || value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new ApiError('INVALID_PARAMS', { message: `${fieldLabel} 必须为字符串字段。` })
  }
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.length > maxLen) {
    throw new ApiError('INVALID_PARAMS', { message: `${fieldLabel} 不能超过 ${maxLen} 个字符。` })
  }
  return trimmed
}

function resolvePathsField(
  rawPaths: FormDataEntryValue[],
  files: readonly UploadBlobLike[],
): string[] {
  if (rawPaths.length === 0) {
    return files.map((file, idx) => file.webkitRelativePath || file.name || `file-${idx + 1}`)
  }

  for (const entry of rawPaths) {
    if (typeof entry !== 'string') {
      throw new ApiError('INVALID_PARAMS', { message: 'paths 字段必须为字符串或 JSON 字符串数组。' })
    }
  }
  const strPaths = rawPaths as string[]

  if (strPaths.length === 1 && strPaths[0]!.trim().startsWith('[')) {
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(strPaths[0]!)
    } catch {
      throw new ApiError('INVALID_PARAMS', { message: 'paths 字段不是合法的 JSON 数组字符串。' })
    }
    if (!Array.isArray(parsedJson) || !parsedJson.every((p) => typeof p === 'string')) {
      throw new ApiError('INVALID_PARAMS', { message: 'paths JSON 必须为字符串数组。' })
    }
    if (parsedJson.length !== files.length) {
      throw new ApiError('INVALID_PARAMS', {
        message: `上传文件数（${files.length}）与 paths 路径数（${parsedJson.length}）不一致。`,
      })
    }
    return parsedJson as string[]
  }

  if (strPaths.length !== files.length) {
    throw new ApiError('INVALID_PARAMS', {
      message: `上传文件数（${files.length}）与 paths 路径数（${strPaths.length}）不一致。`,
    })
  }
  return strPaths
}

function toHydratedResponsePackage(pkg: WorkflowSkillPackage): HydratedArchiveSkillPackage {
  return {
    version: 1,
    dirName: pkg.dirName,
    frontmatter: pkg.frontmatter,
    instructions: pkg.instructions,
    body: pkg.instructions,
    skillMd: pkg.skillMd,
    files: pkg.files,
  }
}

export const POST = apiHandler(async (request: NextRequest) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  assertWorkflowAdmin(authResult.session)
  const actor = getWorkspaceActor(authResult.session)

  const formData = await request.formData().catch(() => null)
  if (!formData) {
    throw new ApiError('INVALID_PARAMS', {
      message: '请求体必须为合法的 multipart/form-data 表单。',
    })
  }

  const rawMode = cleanOptionalFormString(formData.get('mode'), 'mode', 16) || 'parse'
  if (rawMode !== 'parse' && rawMode !== 'create' && rawMode !== 'update') {
    throw new ApiError('INVALID_PARAMS', {
      message: 'mode 参数无效，必须为 parse、create 或 update 之一。',
    })
  }
  const mode: ImportPackageMode = rawMode

  const skillId = cleanOptionalFormString(formData.get('skillId'), 'skillId', 191)
  const rawStage = cleanOptionalFormString(formData.get('stage'), 'stage', 32)
  const rawOverrideStage = cleanOptionalFormString(formData.get('overrideStage'), 'overrideStage', 32)
  const overrideName = cleanOptionalFormString(formData.get('name'), 'Skill 名称', 191)
  const rawDescriptionEntry = formData.get('description')
  const overrideDescription = rawDescriptionEntry === null
    ? undefined
    : cleanOptionalFormString(rawDescriptionEntry, 'Skill 描述', 1000) ?? null
  const overrideTrack = cleanOptionalFormString(formData.get('track'), 'track', 64)

  const parseValidatedStageParam = (rawVal: string | undefined, paramName: string): WorkflowStage | undefined => {
    if (!rawVal || rawVal.toLowerCase() === 'auto') return undefined
    if (!isWorkflowStage(rawVal)) {
      throw new ApiError('INVALID_PARAMS', {
        message: `${paramName} 参数无效，必须为 script_analysis、script_rewrite、asset_extraction 或 storyboard 之一。`,
      })
    }
    if (!stageUsesWorkflowSkill(rawVal)) {
      throw new ApiError('INVALID_PARAMS', {
        message: '第 5 步（生成视频）已由 S4 分镜提示词与全局模型参数直接驱动，不再使用 Skill 配方。',
      })
    }
    return rawVal
  }

  const fallbackStageParam = parseValidatedStageParam(rawStage, 'stage')
  const explicitOverrideStage = parseValidatedStageParam(rawOverrideStage, 'overrideStage')

  let ownedTargetSkill: {
    id: string
    slug: string
    name: string
    track: string
    stage: WorkflowStage
    description: string | null
  } | null = null

  if (mode === 'update') {
    if (!skillId) {
      throw new ApiError('INVALID_PARAMS', {
        message: 'update 模式下必须提供目标自定义 Skill 的 skillId。',
      })
    }
    if (isBuiltinSkillId(skillId)) {
      throw new ApiError('FORBIDDEN', {
        message: '系统内置只读 Skill 不可直接覆盖，请另存为自定义 Skill（使用 create 模式导入）。',
      })
    }

    const ownedRow = await prisma.workflowSkill.findFirst({
      where: { id: skillId, userId: actor.workspaceOwnerId },
    })
    if (!ownedRow) {
      const anyRow = await prisma.workflowSkill.findFirst({
        where: { id: skillId },
      })
      if (
        (anyRow && anyRow.userId === null)
        || getBuiltinWorkflowSkillById(skillId)
        || getBuiltinWorkflowSkillBySlug(skillId)
      ) {
        throw new ApiError('FORBIDDEN', {
          message: '系统内置只读 Skill 不可直接覆盖，请另存为自定义 Skill（使用 create 模式导入）。',
        })
      }
      if (anyRow && anyRow.userId !== actor.workspaceOwnerId) {
        throw new ApiError('FORBIDDEN', {
          message: '无权覆盖其他工作区的自定义 Skill。',
        })
      }
      throw new ApiError('NOT_FOUND', {
        message: '目标自定义 Skill 不存在。',
      })
    }

    const existingStage = isWorkflowStage(ownedRow.stage) && stageUsesWorkflowSkill(ownedRow.stage)
      ? ownedRow.stage
      : 'script_analysis'

    ownedTargetSkill = {
      id: String(ownedRow.id),
      slug: String(ownedRow.slug),
      name: String(ownedRow.name),
      track: String(ownedRow.track),
      stage: existingStage,
      description: typeof ownedRow.description === 'string' ? ownedRow.description : null,
    }
  }

  const archiveEntry = formData.get('archive')
  const rawFileEntries = formData.getAll('files')
  const uploadedFiles: UploadBlobLike[] = []
  for (const entry of rawFileEntries) {
    if (isUploadBlob(entry)) {
      uploadedFiles.push(entry)
    }
  }
  if (rawFileEntries.length > 0 && uploadedFiles.length !== rawFileEntries.length) {
    throw new ApiError('INVALID_PARAMS', {
      message: 'files 字段必须为上传的文件（File/Blob）列表。',
    })
  }

  const hasArchiveBlob = isUploadBlob(archiveEntry)
  if (archiveEntry !== null && !hasArchiveBlob) {
    throw new ApiError('INVALID_PARAMS', {
      message: 'archive 字段必须为上传的 .zip 文件。',
    })
  }

  const parseOptions: ParseSkillPackageOptions = {
    stage: mode === 'update' && ownedTargetSkill
      ? ownedTargetSkill.stage
      : (explicitOverrideStage ?? null),
    fallbackStage: ownedTargetSkill?.stage ?? fallbackStageParam ?? null,
    requireStage: mode === 'create',
    name: overrideName ?? null,
    description: overrideDescription ?? null,
    track: overrideTrack ?? ownedTargetSkill?.track ?? null,
    slug: ownedTargetSkill?.slug ?? null,
  }

  let parsed: ParsedSkillPackageResult

  if (hasArchiveBlob && (archiveEntry.size > 0 || uploadedFiles.length === 0)) {
    if (uploadedFiles.length > 0 && archiveEntry.size > 0) {
      throw new ApiError('INVALID_PARAMS', {
        message: '请勿同时提交 archive 压缩包与 files 文件夹列表。',
      })
    }
    if (archiveEntry.size === 0) {
      throw new ApiError('INVALID_PARAMS', {
        message: '上传的 .zip 压缩包为空。',
      })
    }
    if (archiveEntry.size > MAX_SKILL_ARCHIVE_UPLOAD_BYTES) {
      throw new ApiError('INVALID_PARAMS', {
        message: `上传的 .zip 压缩包大小不能超过 ${Math.round(MAX_SKILL_ARCHIVE_UPLOAD_BYTES / (1024 * 1024))}MB。`,
      })
    }
    const zipBuffer = Buffer.from(await archiveEntry.arrayBuffer())
    try {
      parsed = parseSkillPackageZipArchive(zipBuffer, {
        ...parseOptions,
        archiveFileName: archiveEntry.name ?? null,
      })
    } catch (err) {
      throw new ApiError('INVALID_PARAMS', {
        message: err instanceof Error ? err.message : '解析 .zip 技能包失败。',
      })
    }
  } else if (uploadedFiles.length > 0) {
    const resolvedPaths = resolvePathsField(formData.getAll('paths'), uploadedFiles)
    const rawInputs: SkillArchiveRawFileInput[] = []
    let nonIgnoredUploadBytes = 0

    try {
      for (let i = 0; i < uploadedFiles.length; i += 1) {
        const fileBlob = uploadedFiles[i]!
        const relPath = resolvedPaths[i]!
        const validated = validateRawArchiveEntryPath(relPath, { allowTrailingSlash: true })
        if (validated.isDirectory) continue

        if (isIgnoredSkillArchivePath(validated.cleanedPath)) {
          rawInputs.push({ relativePath: relPath, content: Buffer.alloc(0) })
          continue
        }

        if (fileBlob.size > MAX_SKILL_PACKAGE_FILE_BYTES) {
          throw new Error(
            `Skill 文件「${validated.cleanedPath}」大小（${fileBlob.size} 字节）超过单文件上限（${MAX_SKILL_PACKAGE_FILE_BYTES} 字节）。`,
          )
        }
        nonIgnoredUploadBytes += fileBlob.size
        if (nonIgnoredUploadBytes > MAX_SKILL_ARCHIVE_UPLOAD_BYTES) {
          throw new Error(
            `上传的 Skill 文件夹有效文件总体积超过 ${Math.round(MAX_SKILL_ARCHIVE_UPLOAD_BYTES / (1024 * 1024))}MB 上限。`,
          )
        }

        const contentBuf = Buffer.from(await fileBlob.arrayBuffer())
        rawInputs.push({
          relativePath: relPath,
          content: contentBuf,
        })
      }

      parsed = parseSkillPackageFileEntries(rawInputs, parseOptions)
    } catch (err) {
      throw new ApiError('INVALID_PARAMS', {
        message: err instanceof Error ? err.message : '解析上传的 Skill 文件夹失败。',
      })
    }
  } else {
    throw new ApiError('INVALID_PARAMS', {
      message: '请上传 .zip 压缩包（archive）或标准化 Skill 文件夹文件列表（files + paths）。',
    })
  }

  if (mode === 'parse') {
    return NextResponse.json({
      mode: 'parse',
      skillPackage: parsed.skillPackage,
      summary: parsed.summary,
      skill: null,
    })
  }

  if (mode === 'create') {
    const targetStage = parsed.skillPackage.frontmatter.stage
    if (formData.get('requireStageMatch') === 'true' && targetStage !== fallbackStageParam) {
      throw new ApiError('INVALID_PARAMS', { message: `安装包声明阶段 ${targetStage}，与当前步骤 ${fallbackStageParam} 不同。请在对应步骤上传。` })
    }
    const rawCandidateSlug = sanitizeSkillDirName(
      parsed.skillPackage.frontmatter.slug || parsed.skillPackage.dirName,
      '',
    )
    let createSlug: string | undefined
    if (
      rawCandidateSlug
      && rawCandidateSlug !== 'custom-skill'
      && !isStaticBuiltinSkillSlug(rawCandidateSlug, targetStage)
    ) {
      const existingSameSlug = await prisma.workflowSkill.findFirst({
        where: { userId: actor.workspaceOwnerId, slug: rawCandidateSlug },
      })
      if (!existingSameSlug) {
        createSlug = rawCandidateSlug
      }
    }

    const createdSkill = await createWorkflowSkill({
      workspaceOwnerId: actor.workspaceOwnerId,
      input: {
        ...(createSlug ? { slug: createSlug } : {}),
        name: overrideName || parsed.skillPackage.frontmatter.name,
        track: overrideTrack || parsed.skillPackage.frontmatter.track,
        stage: targetStage,
        description: overrideDescription !== undefined
          ? overrideDescription
          : parsed.skillPackage.frontmatter.description,
        systemPrompt: parsed.skillPackage.instructions,
        skillPackage: {
          dirName: parsed.skillPackage.dirName,
          files: parsed.skillPackage.files,
        },
        changeNote: '通过导入标准化 Skill 包创建',
      },
    })

    return NextResponse.json(
      {
        mode: 'create',
        skillPackage: createdSkill.skillPackage
          ? toHydratedResponsePackage(createdSkill.skillPackage)
          : parsed.skillPackage,
        summary: parsed.summary,
        skill: createdSkill,
      },
      { status: 201 },
    )
  }

  // mode === 'update'
  const updatedSkill = await publishWorkflowSkillVersion({
    workspaceOwnerId: actor.workspaceOwnerId,
    skillId: ownedTargetSkill!.id,
    input: {
      name: overrideName || parsed.skillPackage.frontmatter.name || ownedTargetSkill!.name,
      description: overrideDescription !== undefined
        ? overrideDescription
        : (parsed.skillPackage.frontmatter.description || ownedTargetSkill!.description),
      systemPrompt: parsed.skillPackage.instructions,
      skillPackage: {
        dirName: parsed.skillPackage.dirName,
        files: parsed.skillPackage.files,
      },
      changeNote: '通过导入标准化 Skill 包更新版本',
    },
  })

  return NextResponse.json({
    mode: 'update',
    skillPackage: updatedSkill.skillPackage
      ? toHydratedResponsePackage(updatedSkill.skillPackage)
      : parsed.skillPackage,
    summary: parsed.summary,
    skill: updatedSkill,
  })
})
