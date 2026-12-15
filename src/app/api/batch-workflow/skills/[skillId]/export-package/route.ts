import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth, type AuthSession } from '@/lib/api-auth'
import { hasAccountPermissions, isManagementRole, normalizeAccountRole } from '@/lib/account/permissions'
import { getWorkspaceActor } from '@/lib/collaboration/access'
import { getWorkflowSkillById } from '@/lib/batch-workflow/service'
import { resolveSkillPackage } from '@/lib/batch-workflow/skill-package'
import {
  buildSkillPackageZipArchive,
  buildZipContentDisposition,
} from '@/lib/batch-workflow/skill-package-archive'

function isWorkflowAdmin(session: AuthSession): boolean {
  const role = normalizeAccountRole(session.user.role)
  return isManagementRole(role) && hasAccountPermissions(session.user, ['admin'])
}

function assertWorkflowAdmin(session: AuthSession): void {
  if (!isWorkflowAdmin(session)) {
    throw new ApiError('FORBIDDEN', {
      message: '仅管理员可执行 Skill 包导出操作。',
    })
  }
}

export const GET = apiHandler(async (
  _request: NextRequest,
  context: { params: Promise<{ skillId: string }> },
) => {
  const authResult = await requireUserAuth()
  if (isErrorResponse(authResult)) return authResult
  assertWorkflowAdmin(authResult.session)
  const actor = getWorkspaceActor(authResult.session)

  const { skillId } = await context.params
  const trimmedId = skillId?.trim()
  if (!trimmedId) {
    throw new ApiError('INVALID_PARAMS', { message: '缺少 skillId 参数。' })
  }

  const skill = await getWorkflowSkillById({
    workspaceOwnerId: actor.workspaceOwnerId,
    skillId: trimmedId,
  })
  if (!skill) {
    throw new ApiError('NOT_FOUND', { message: 'Skill 不存在或无权访问。' })
  }

  const pkg = resolveSkillPackage(skill)
  const zipBuffer = buildSkillPackageZipArchive(pkg)
  const contentDisposition = buildZipContentDisposition(pkg.dirName, skill.slug)

  return new NextResponse(new Uint8Array(zipBuffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': contentDisposition,
      'Content-Length': String(zipBuffer.byteLength),
      'Cache-Control': 'no-store',
    },
  })
})
