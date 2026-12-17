import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth, type AuthSession } from '@/lib/api-auth'
import { hasAccountPermissions, isManagementRole, normalizeAccountRole } from '@/lib/account/permissions'
import { getWorkspaceActor } from '@/lib/collaboration/access'
import { getWorkflowSkillById } from '@/lib/batch-workflow/service'
import { normalizeSkillPackage, parseSkillPackageInputPayload, resolveSkillPackage } from '@/lib/batch-workflow/skill-package'
import { executeSkillPackageScript } from '@/lib/batch-workflow/skill-script-runner'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertWorkflowAdmin(session: AuthSession): void {
  const role = normalizeAccountRole(session.user.role)
  if (!isManagementRole(role) || !hasAccountPermissions(session.user, ['admin'])) {
    throw new ApiError('FORBIDDEN', {
      message: '仅管理员可执行 Skill 脚本测试运行操作。',
    })
  }
}

export const POST = apiHandler(async (
  request: NextRequest,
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

  const body = await request.json().catch(() => null)
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_PARAMS', { message: '请求体必须为有效的 JSON 对象。' })
  }

  const scriptPath = typeof body.scriptPath === 'string' ? body.scriptPath.trim() : ''
  if (!scriptPath) {
    throw new ApiError('INVALID_PARAMS', { message: '缺少目标脚本路径（scriptPath）。' })
  }

  const skill = await getWorkflowSkillById({
    workspaceOwnerId: actor.workspaceOwnerId,
    skillId: trimmedId,
  })
  if (!skill) {
    throw new ApiError('NOT_FOUND', { message: 'Skill 不存在或无权访问。' })
  }

  let pkg = resolveSkillPackage(skill)
  if (body.skillPackage !== undefined && body.skillPackage !== null) {
    try {
      const parsedInput = parseSkillPackageInputPayload(body.skillPackage)
      pkg = normalizeSkillPackage(parsedInput, skill)
    } catch (err) {
      throw new ApiError('INVALID_PARAMS', {
        message: err instanceof Error ? err.message : 'skillPackage 格式无效。',
      })
    }
  }

  const role = normalizeAccountRole(authResult.session.user.role)
  const result = await executeSkillPackageScript({
    pkg,
    scriptPath,
    inputJson: body.inputJson,
    args: Array.isArray(body.args) ? body.args.map((a) => String(a)) : undefined,
    allowUntrustedCustomScripts: role === 'super_admin',
  })

  return NextResponse.json({ result })
})
