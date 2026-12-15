import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { AuthSession } from '@/lib/api-auth'
import { buildMockRequest } from '../../../helpers/request'

const authState = vi.hoisted(() => ({
  user: null as AuthSession['user'] | null,
}))

const db = vi.hoisted(() => ({
  skills: [] as Array<Record<string, unknown>>,
  packages: new Map<string, { skillId: string; dirName: string; files: Record<string, string> }>(),
  seq: 1,
}))

const prismaMock = vi.hoisted(() => {
  function matchesSkillWhere(row: Record<string, unknown>, where?: Record<string, unknown>): boolean {
    if (!where) return true
    if (where.id !== undefined && row.id !== where.id) return false
    if (where.slug !== undefined && row.slug !== where.slug) return false
    if (where.stage !== undefined && row.stage !== where.stage) return false
    if (where.userId !== undefined && row.userId !== where.userId) return false
    if (Array.isArray(where.OR)) {
      const orMatched = (where.OR as Array<Record<string, unknown>>).some((clause) =>
        matchesSkillWhere(row, clause),
      )
      if (!orMatched) return false
    }
    if (Array.isArray(where.AND)) {
      const andMatched = (where.AND as Array<Record<string, unknown>>).every((clause) =>
        matchesSkillWhere(row, clause),
      )
      if (!andMatched) return false
    }
    return true
  }

  const tx = {
    workflowSkill: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        db.skills.filter((s) => matchesSkillWhere(s, where)),
      ),
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        db.skills.find((s) => matchesSkillWhere(s, where)) || null,
      ),
      updateMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date()
        const row = {
          id: `sk_${db.seq++}`,
          parentSkillId: null,
          changeNote: null,
          fewShotExamples: [],
          outputSchema: null,
          modelPreferences: null,
          qcRules: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        }
        db.skills.push(row)
        return row
      }),
    },
    workflowSkillPackage: {
      findMany: vi.fn(async ({ where }: { where?: { skillId?: { in?: string[] } } } = {}) => {
        const ids = where?.skillId?.in || []
        return ids.map((id) => db.packages.get(id)).filter(Boolean)
      }),
      upsert: vi.fn(async ({ where, create }: { where: { skillId: string }; create: { skillId: string; dirName: string; files: Record<string, string> } }) => {
        db.packages.set(where.skillId, { ...create })
        return create
      }),
      deleteMany: vi.fn(async ({ where }: { where?: { skillId?: { in?: string[] } } }) => {
        for (const id of where?.skillId?.in || []) db.packages.delete(id)
        return { count: 1 }
      }),
    },
  }
  return {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => await fn(tx)),
  }
})

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/api-auth', () => ({
  requireUserAuth: vi.fn(async () => {
    if (!authState.user) {
      return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: '未登录' } }, { status: 401 })
    }
    return { session: { user: authState.user } as AuthSession }
  }),
  isErrorResponse: (val: unknown) => val instanceof NextResponse,
}))

import { GET as listSkillsGET, POST as createSkillPOST } from '@/app/api/batch-workflow/skills/route'
import { GET as getSkillGET, PATCH as patchSkillPATCH } from '@/app/api/batch-workflow/skills/[skillId]/route'
import { POST as runSkillScriptPOST } from '@/app/api/batch-workflow/skills/[skillId]/run-script/route'
import { POST as importSkillPackagePOST } from '@/app/api/batch-workflow/skills/import-package/route'
import { GET as exportSkillPackageGET } from '@/app/api/batch-workflow/skills/[skillId]/export-package/route'
import { BUILTIN_SKILL_PACKAGE_FILES } from '@/lib/batch-workflow/builtin-skill-packages.generated'
import {
  buildSkillPackageZipArchive,
  parseSkillPackageZipArchive,
  UNTRUSTED_CUSTOM_SCRIPT_WARNING_PREFIX,
} from '@/lib/batch-workflow/skill-package-archive'

describe('batch-workflow Skill Package API & run-script contract', () => {
  beforeEach(() => {
    db.skills = []
    db.packages.clear()
    db.seq = 1
    authState.user = {
      id: 'admin-1',
      name: 'admin-user',
      role: 'admin',
      permissions: ['admin', 'read'],
      workspaceOwnerId: null,
    } as AuthSession['user']
  })

  it('creates and versions modular SKILL.md packages, strips skillPackage for non-admins, and enforces super_admin sandbox boundary on run-script', async () => {
    const createRes = await createSkillPOST(
      buildMockRequest({
        path: '/api/batch-workflow/skills',
        method: 'POST',
        body: {
          stage: 'storyboard',
          name: '模块化分镜包',
          skillPackage: {
            dirName: 'modular-sb',
            files: {
              'SKILL.md': '---\nname: "模块化分镜包"\ndescription: "使用外部参考和脚本"\nstage: "storyboard"\n---\n\n请优先查阅 references/pacing.md 并运行 scripts/check.py。',
              'references/pacing.md': '# 节奏规则\n单镜 6-10s。\n',
              'assets/template.txt': '【关键锁定】模板',
              'scripts/check.py': 'import json, sys\nprint(json.dumps({"ok": True, "source": "custom"}))\n',
              'custom_dir/notes.txt': '任意扩展目录文件',
            },
          },
        },
      }),
      { params: Promise.resolve({}) },
    )
    expect(createRes.status).toBe(201)
    const { skill: created } = await createRes.json() as {
      skill: {
        id: string
        systemPrompt: string
        skillPackage: { files: Record<string, string> }
      }
    }
    expect(created.systemPrompt).toContain('请优先查阅 references/pacing.md')
    expect(Object.keys(created.skillPackage.files)).toEqual([
      'SKILL.md',
      'references/pacing.md',
      'assets/template.txt',
      'scripts/check.py',
      'custom_dir/notes.txt',
    ])

    // Version v2 preserves & updates modular files
    const patchRes = await patchSkillPATCH(
      buildMockRequest({
        path: `/api/batch-workflow/skills/${created.id}`,
        method: 'PATCH',
        body: {
          saveAsNewVersion: true,
          skillPackage: {
            files: {
              ...created.skillPackage.files,
              'references/pacing.md': '# 节奏规则 v2\n单镜 4-8s。\n',
            },
          },
        },
      }),
      { params: Promise.resolve({ skillId: created.id }) },
    )
    expect(patchRes.status).toBe(200)
    const { skill: v2 } = await patchRes.json() as {
      skill: { id: string; version: number; skillPackage: { files: Record<string, string> } }
    }
    expect(v2.version).toBe(2)
    expect(v2.skillPackage.files['references/pacing.md']).toContain('4-8s')

    // Regular tenant admin cannot run custom modified .py, but CAN run SHA-256 audited built-in scripts
    const customBlockedRes = await runSkillScriptPOST(
      buildMockRequest({
        path: `/api/batch-workflow/skills/${v2.id}/run-script`,
        method: 'POST',
        body: { scriptPath: 'scripts/check.py', inputJson: {} },
      }),
      { params: Promise.resolve({ skillId: v2.id }) },
    )
    expect(customBlockedRes.status).toBe(200)
    const customBlockedJson = await customBlockedRes.json() as { result: { ok: boolean; engine: string } }
    expect(customBlockedJson.result.ok).toBe(false)
    expect(customBlockedJson.result.engine).toBe('blocked')

    const builtinScriptRes = await runSkillScriptPOST(
      buildMockRequest({
        path: '/api/batch-workflow/skills/builtin-skill:sb-seedance-fast-commerce/run-script',
        method: 'POST',
        body: {
          scriptPath: 'scripts/helper.py',
          inputJson: {
            shots: [{
              shotId: 'shot_1',
              durationSec: 8,
              videoPrompt: '[出镜角色-物品-场景]\n【素材与场景状态】\n｜镜头1｜\n【关键锁定】',
              referencedAssetIds: [],
            }],
          },
        },
      }),
      { params: Promise.resolve({ skillId: 'builtin-skill:sb-seedance-fast-commerce' }) },
    )
    expect(builtinScriptRes.status).toBe(200)
    const builtinScriptJson = await builtinScriptRes.json() as {
      result: { ok: boolean; parsedJson: { ok: boolean; shotCount: number } }
    }
    expect(builtinScriptJson.result.ok).toBe(true)
    expect(builtinScriptJson.result.parsedJson.ok).toBe(true)
    expect(builtinScriptJson.result.parsedJson.shotCount).toBe(1)

    // Super admin CAN run custom scripts cleanly in isolated sandbox
    authState.user = {
      id: 'super-1',
      name: 'superadmin',
      role: 'super_admin',
      permissions: ['admin', 'read'],
      workspaceOwnerId: 'admin-1',
    } as AuthSession['user']
    const superAdminRes = await runSkillScriptPOST(
      buildMockRequest({
        path: `/api/batch-workflow/skills/${v2.id}/run-script`,
        method: 'POST',
        body: {
          scriptPath: 'scripts/check.py',
          skillPackage: { files: v2.skillPackage.files },
        },
      }),
      { params: Promise.resolve({ skillId: v2.id }) },
    )
    expect(superAdminRes.status).toBe(200)
    const superAdminJson = await superAdminRes.json() as { result: { ok: boolean; parsedJson: { source: string } } }
    expect(superAdminJson.result.ok).toBe(true)
    expect(superAdminJson.result.parsedJson.source).toBe('custom')

    // Non-admin viewer never receives skillPackage or systemPrompt, and gets 403 on run-script
    authState.user = {
      id: 'member-1',
      name: 'member',
      role: 'writer',
      permissions: ['read'],
      workspaceOwnerId: 'admin-1',
    } as AuthSession['user']
    const memberList = await listSkillsGET(
      buildMockRequest({ path: '/api/batch-workflow/skills', method: 'GET' }),
      { params: Promise.resolve({}) },
    )
    expect(memberList.status).toBe(200)
    const memberListBody = await memberList.json() as { skills: Array<Record<string, unknown>> }
    const memberItem = memberListBody.skills.find((s) => s.id === v2.id)
    expect(memberItem).toBeDefined()
    expect('skillPackage' in (memberItem || {})).toBe(false)
    expect('systemPrompt' in (memberItem || {})).toBe(false)

    const memberDetail = await getSkillGET(
      buildMockRequest({ path: `/api/batch-workflow/skills/${v2.id}`, method: 'GET' }),
      { params: Promise.resolve({ skillId: v2.id }) },
    )
    expect(memberDetail.status).toBe(200)
    const memberDetailBody = await memberDetail.json() as { skill: Record<string, unknown> }
    expect('skillPackage' in memberDetailBody.skill).toBe(false)

    const memberRunScript = await runSkillScriptPOST(
      buildMockRequest({
        path: '/api/batch-workflow/skills/builtin-skill:sb-seedance-fast-commerce/run-script',
        method: 'POST',
        body: {
          scriptPath: 'scripts/helper.py',
          skillPackage: { files: BUILTIN_SKILL_PACKAGE_FILES['sb-seedance-fast-commerce'] },
        },
      }),
      { params: Promise.resolve({ skillId: 'builtin-skill:sb-seedance-fast-commerce' }) },
    )
    expect(memberRunScript.status).toBe(403)
  })

  it('enforces auth & RBAC on import-package and export-package (401 unauthenticated, 403 non-admin)', async () => {
    authState.user = null

    const unauthForm = new FormData()
    unauthForm.append('mode', 'parse')
    const unauthImport = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: unauthForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(unauthImport.status).toBe(401)

    const unauthExport = await exportSkillPackageGET(
      buildMockRequest({
        path: '/api/batch-workflow/skills/builtin-skill:sa-commerce-viral-deconstruct/export-package',
        method: 'GET',
      }),
      { params: Promise.resolve({ skillId: 'builtin-skill:sa-commerce-viral-deconstruct' }) },
    )
    expect(unauthExport.status).toBe(401)

    authState.user = {
      id: 'writer-1',
      name: 'subaccount-writer',
      role: 'writer',
      permissions: ['read', 'scriptWrite'],
      workspaceOwnerId: 'admin-1',
    } as AuthSession['user']

    const writerImport = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: unauthForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(writerImport.status).toBe(403)

    const writerExport = await exportSkillPackageGET(
      buildMockRequest({
        path: '/api/batch-workflow/skills/builtin-skill:sa-commerce-viral-deconstruct/export-package',
        method: 'GET',
      }),
      { params: Promise.resolve({ skillId: 'builtin-skill:sa-commerce-viral-deconstruct' }) },
    )
    expect(writerExport.status).toBe(403)
  })

  it('supports ZIP & folder import (parse / create / update), protects built-in & cross-tenant skills, and exports standard .zip archives', async () => {
    // 1. Export a built-in Skill as standard .zip and verify headers + ZIP structure
    const builtinExportRes = await exportSkillPackageGET(
      buildMockRequest({
        path: '/api/batch-workflow/skills/builtin-skill:sa-commerce-viral-deconstruct/export-package',
        method: 'GET',
      }),
      { params: Promise.resolve({ skillId: 'builtin-skill:sa-commerce-viral-deconstruct' }) },
    )
    expect(builtinExportRes.status).toBe(200)
    expect(builtinExportRes.headers.get('Content-Type')).toBe('application/zip')
    expect(builtinExportRes.headers.get('Content-Disposition')).toContain(
      'filename="sa-commerce-viral-deconstruct.zip"',
    )
    expect(builtinExportRes.headers.get('Content-Disposition')).toContain("filename*=UTF-8''")
    const exportedZipBytes = Buffer.from(await builtinExportRes.arrayBuffer())
    const unpackedBuiltin = parseSkillPackageZipArchive(exportedZipBytes)
    expect(unpackedBuiltin.skillPackage.dirName).toBe('sa-commerce-viral-deconstruct')
    expect(unpackedBuiltin.skillPackage.files).toEqual(
      BUILTIN_SKILL_PACKAGE_FILES['sa-commerce-viral-deconstruct'],
    )

    // 2. mode='parse' via .zip archive (with custom script warning)
    const customZip = buildSkillPackageZipArchive({
      dirName: 'my-drama-hook',
      files: {
        'SKILL.md': [
          '---',
          'name: "黄金3秒短剧洗稿"',
          'description: "强化开头反转冲突"',
          'slug: "rw-golden-3s"',
          'stage: "script_rewrite"',
          '---',
          '',
          '请先查阅 references/hook-patterns.md，并遵守 assets/qc-rules.json。',
        ].join('\n'),
        'references/hook-patterns.md': '# 黄金3秒钩子库\n1. 身份反差\n2. 紧急危机\n',
        'assets/qc-rules.json': JSON.stringify({ maxChars: 1800, checklist: ['前3秒必须有冲突'] }),
        'scripts/custom_qc.py': 'import json\nprint(json.dumps({"ok": True}))\n',
      },
    })

    const parseForm = new FormData()
    parseForm.append('mode', 'parse')
    parseForm.append('archive', new File([new Uint8Array(customZip)], 'my-drama-hook.zip', { type: 'application/zip' }))

    const parseRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: parseForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(parseRes.status).toBe(200)
    const parseJson = await parseRes.json() as {
      mode: string
      skill: null
      skillPackage: {
        version: number
        dirName: string
        body: string
        instructions: string
        frontmatter: { name: string; stage: string; slug: string }
        files: Record<string, string>
      }
      summary: {
        dirName: string
        fileCount: number
        totalBytes: number
        scriptPaths: string[]
        referencePaths: string[]
        assetPaths: string[]
        warnings: string[]
      }
    }
    expect(parseJson.mode).toBe('parse')
    expect(parseJson.skill).toBeNull()
    expect(parseJson.skillPackage.version).toBe(1)
    expect(parseJson.skillPackage.dirName).toBe('my-drama-hook')
    expect(parseJson.skillPackage.frontmatter.stage).toBe('script_rewrite')
    expect(parseJson.skillPackage.body).toContain('references/hook-patterns.md')
    expect(parseJson.summary.fileCount).toBe(4)
    expect(parseJson.summary.scriptPaths).toEqual(['scripts/custom_qc.py'])
    expect(parseJson.summary.referencePaths).toEqual(['references/hook-patterns.md'])
    expect(parseJson.summary.assetPaths).toEqual(['assets/qc-rules.json'])
    expect(
      parseJson.summary.warnings.some((w) => w.includes(UNTRUSTED_CUSTOM_SCRIPT_WARNING_PREFIX)),
    ).toBe(true)
    expect(db.skills).toHaveLength(0)

    // 3. mode='create' via multi-file folder upload (`files` + `paths` + stage fallback + clutter filtering)
    const createForm = new FormData()
    createForm.append('mode', 'create')
    createForm.append('stage', 'asset_extraction')
    const folderEntries: Array<[string, Uint8Array | string]> = [
      [
        'char-sheet-pro/SKILL.md',
        [
          '---',
          'name: "三视图精细资产提取"',
          'description: "自动拆解主次阶段造型"',
          'slug: "ae-char-sheet-pro"',
          '---',
          '',
          '提取全部人物、场景、道具并参考 references/turnaround.md。',
        ].join('\n'),
      ],
      ['char-sheet-pro/references/turnaround.md', '# 三视图纯白背景规范\n保持全身无遮挡。'],
      ['char-sheet-pro/assets/output-schema.json', '{"type":"object","required":["items"]}'],
      ['char-sheet-pro/.DS_Store', new Uint8Array([0x00, 0x01, 0x02])],
    ]
    for (const [relPath, content] of folderEntries) {
      const part = typeof content === 'string' ? content : new Uint8Array(content)
      createForm.append('files', new File([part], relPath.split('/').pop()!))
      createForm.append('paths', relPath)
    }

    const createRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: createForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(createRes.status).toBe(201)
    const createJson = await createRes.json() as {
      mode: string
      summary: { dirName: string; fileCount: number; warnings: string[] }
      skill: {
        id: string
        slug: string
        name: string
        stage: string
        version: number
        outputSchema: Record<string, unknown> | null
        skillPackage: { dirName: string; files: Record<string, string> }
      }
    }
    expect(createJson.mode).toBe('create')
    expect(createJson.summary.dirName).toBe('char-sheet-pro')
    expect(createJson.summary.fileCount).toBe(3)
    expect(createJson.summary.warnings.some((w) => w.includes('.DS_Store'))).toBe(true)
    expect(createJson.skill.id).toMatch(/^sk_/)
    expect(createJson.skill.stage).toBe('asset_extraction')
    expect(createJson.skill.name).toBe('三视图精细资产提取')
    expect(createJson.skill.version).toBe(1)
    expect(createJson.skill.outputSchema).toEqual({ type: 'object', required: ['items'] })
    expect(db.packages.get(createJson.skill.id)?.dirName).toBe('char-sheet-pro')

    // 4. mode='update': rejects built-in read-only Skill & cross-tenant Skill, succeeds on owned custom Skill
    const updateBuiltinForm = new FormData()
    updateBuiltinForm.append('mode', 'update')
    updateBuiltinForm.append('skillId', 'builtin-skill:sa-commerce-viral-deconstruct')
    updateBuiltinForm.append('archive', new File([new Uint8Array(customZip)], 'my-drama-hook.zip'))
    const updateBuiltinRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: updateBuiltinForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(updateBuiltinRes.status).toBe(403)
    const updateBuiltinErr = await updateBuiltinRes.json() as { error: { message: string } }
    expect(updateBuiltinErr.error.message).toContain('内置只读 Skill')

    // Insert another tenant's custom skill and verify 403 cross-tenant protection
    db.skills.push({
      id: 'sk_other_tenant',
      userId: 'other-owner-99',
      slug: 'other-secret-skill',
      name: '他人私有配方',
      track: 'short_drama_commerce',
      stage: 'storyboard',
      version: 1,
      isDefault: false,
      description: null,
      systemPrompt: 'secret',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    const crossTenantForm = new FormData()
    crossTenantForm.append('mode', 'update')
    crossTenantForm.append('skillId', 'sk_other_tenant')
    crossTenantForm.append('archive', new File([new Uint8Array(customZip)], 'my-drama-hook.zip'))
    const crossTenantRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: crossTenantForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(crossTenantRes.status).toBe(403)

    // Cross-tenant export returns 404
    const crossTenantExport = await exportSkillPackageGET(
      buildMockRequest({
        path: '/api/batch-workflow/skills/sk_other_tenant/export-package',
        method: 'GET',
      }),
      { params: Promise.resolve({ skillId: 'sk_other_tenant' }) },
    )
    expect(crossTenantExport.status).toBe(404)

    // Owned custom skill update publishes v2 cleanly (also testing JSON-stringified `paths`)
    const updateOwnedForm = new FormData()
    updateOwnedForm.append('mode', 'update')
    updateOwnedForm.append('skillId', createJson.skill.id)
    updateOwnedForm.append('name', '三视图精细资产提取 v2')
    updateOwnedForm.append(
      'files',
      new File(
        ['---\nname: "三视图精细资产提取 v2"\nstage: "asset_extraction"\n---\n\n升级版三视图资产提取核心指令。'],
        'SKILL.md',
      ),
    )
    updateOwnedForm.append(
      'files',
      new File(['# 新增道具光影细则\n统一柔光箱顶光。'], 'prop-lighting.md'),
    )
    updateOwnedForm.append(
      'paths',
      JSON.stringify(['char-sheet-pro/SKILL.md', 'char-sheet-pro/references/prop-lighting.md']),
    )

    const updateOwnedRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: updateOwnedForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(updateOwnedRes.status).toBe(200)
    const updateOwnedJson = await updateOwnedRes.json() as {
      mode: string
      skill: {
        id: string
        version: number
        parentSkillId: string
        name: string
        skillPackage: { files: Record<string, string> }
      }
    }
    expect(updateOwnedJson.mode).toBe('update')
    expect(updateOwnedJson.skill.version).toBe(2)
    expect(updateOwnedJson.skill.parentSkillId).toBe(createJson.skill.id)
    expect(updateOwnedJson.skill.name).toBe('三视图精细资产提取 v2')
    expect(updateOwnedJson.skill.skillPackage.files['references/prop-lighting.md']).toContain('柔光箱顶光')

    // 5. Export updated custom Skill v2 as .zip and verify round-trip
    const customExportRes = await exportSkillPackageGET(
      buildMockRequest({
        path: `/api/batch-workflow/skills/${updateOwnedJson.skill.id}/export-package`,
        method: 'GET',
      }),
      { params: Promise.resolve({ skillId: updateOwnedJson.skill.id }) },
    )
    expect(customExportRes.status).toBe(200)
    const customZipBuf = Buffer.from(await customExportRes.arrayBuffer())
    const reparsedCustom = parseSkillPackageZipArchive(customZipBuf)
    expect(reparsedCustom.skillPackage.dirName).toBe('char-sheet-pro')
    expect(reparsedCustom.skillPackage.files['references/prop-lighting.md']).toContain('柔光箱顶光')

    // 6. Malicious path traversal in folder upload returns 400 INVALID_PARAMS
    const evilForm = new FormData()
    evilForm.append('mode', 'parse')
    evilForm.append('files', new File(['evil'], 'passwd'))
    evilForm.append('paths', '../../etc/passwd')
    const evilRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: evilForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(evilRes.status).toBe(400)
  })

  it('preserves valid SKILL.md frontmatter stage over FormData fallback stage, and falls back to FormData stage when SKILL.md omits or declares non-S1-S4 stage', async () => {
    // Case A: SKILL.md explicitly declares `stage: script_rewrite`, while UI attaches fallback `stage: storyboard`
    const rewriteZip = buildSkillPackageZipArchive({
      dirName: 'rw-preserve-stage',
      files: {
        'SKILL.md': [
          '---',
          'name: "带合法阶段的洗稿包"',
          'slug: "rw-preserve-stage"',
          'stage: "script_rewrite"',
          '---',
          '',
          '请严格保持原视频节奏并输出改写分场 JSON。',
        ].join('\n'),
        'references/pacing.md': '# 节奏守恒\n保持时长一致。',
      },
    })

    const parseWithFallbackForm = new FormData()
    parseWithFallbackForm.append('mode', 'parse')
    parseWithFallbackForm.append('stage', 'storyboard')
    parseWithFallbackForm.append(
      'archive',
      new File([new Uint8Array(rewriteZip)], 'rw-preserve-stage.zip', { type: 'application/zip' }),
    )
    const parseRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: parseWithFallbackForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(parseRes.status).toBe(200)
    const parseJson = await parseRes.json() as {
      skillPackage: { frontmatter: { stage: string; description: string }; files: Record<string, string> }
      summary: { warnings: string[] }
    }
    expect(parseJson.skillPackage.frontmatter.stage).toBe('script_rewrite')
    expect(parseJson.skillPackage.files['SKILL.md']).toContain('stage: "script_rewrite"')
    expect(parseJson.summary.warnings).toEqual([])

    const createWithFallbackForm = new FormData()
    createWithFallbackForm.append('mode', 'create')
    createWithFallbackForm.append('stage', 'storyboard')
    createWithFallbackForm.append(
      'archive',
      new File([new Uint8Array(rewriteZip)], 'rw-preserve-stage.zip', { type: 'application/zip' }),
    )
    const createRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: createWithFallbackForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(createRes.status).toBe(201)
    const createJson = await createRes.json() as {
      skill: { stage: string; description: string; skillPackage: { frontmatter: { stage: string } } }
      summary: { warnings: string[] }
    }
    expect(createJson.skill.stage).toBe('script_rewrite')
    expect(createJson.skill.skillPackage.frontmatter.stage).toBe('script_rewrite')
    expect(createJson.skill.description).not.toContain('六段式防穿帮规范编排可直接生成视频的分镜脚本')
    expect(createJson.summary.warnings).toEqual([])

    // Case B: SKILL.md omits `stage` -> falls back cleanly to FormData `stage: storyboard`
    const missingStageZip = buildSkillPackageZipArchive({
      dirName: 'external-claude-skill',
      files: {
        'SKILL.md': [
          '---',
          'name: "外部无阶段Skill"',
          'description: "外部通用提示词包"',
          '---',
          '',
          '外部导入的分镜核心指令。',
        ].join('\n'),
      },
    })
    const fallbackCreateForm = new FormData()
    fallbackCreateForm.append('mode', 'create')
    fallbackCreateForm.append('stage', 'storyboard')
    fallbackCreateForm.append(
      'archive',
      new File([new Uint8Array(missingStageZip)], 'external-claude-skill.zip', { type: 'application/zip' }),
    )
    const fallbackCreateRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: fallbackCreateForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(fallbackCreateRes.status).toBe(201)
    const fallbackCreateJson = await fallbackCreateRes.json() as {
      skill: { stage: string; skillPackage: { frontmatter: { stage: string } } }
      summary: { warnings: string[] }
    }
    expect(fallbackCreateJson.skill.stage).toBe('storyboard')
    expect(fallbackCreateJson.skill.skillPackage.frontmatter.stage).toBe('storyboard')
    expect(fallbackCreateJson.summary.warnings.some((w) => w.includes('兜底解析'))).toBe(true)

    // Case C: SKILL.md has third-party non-S1-S4 `stage: draft` -> degrades to FormData fallback `storyboard` with warning
    const thirdPartyStageZip = buildSkillPackageZipArchive({
      dirName: 'third-party-draft-skill',
      files: {
        'SKILL.md': [
          '---',
          'name: "第三方Draft阶段Skill"',
          'stage: "draft"',
          '---',
          '',
          '第三方 Agent 规范导入指令。',
        ].join('\n'),
      },
    })
    const thirdPartyForm = new FormData()
    thirdPartyForm.append('mode', 'create')
    thirdPartyForm.append('stage', 'storyboard')
    thirdPartyForm.append(
      'archive',
      new File([new Uint8Array(thirdPartyStageZip)], 'third-party-draft-skill.zip', { type: 'application/zip' }),
    )
    const thirdPartyRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: thirdPartyForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(thirdPartyRes.status).toBe(201)
    const thirdPartyJson = await thirdPartyRes.json() as {
      skill: { stage: string }
      summary: { warnings: string[] }
    }
    expect(thirdPartyJson.skill.stage).toBe('storyboard')
    expect(thirdPartyJson.summary.warnings.some((w) => w.includes('stage="draft" 无效'))).toBe(true)

    // Case D: Neither SKILL.md nor FormData provides valid stage in mode='create' -> 400 INVALID_PARAMS
    const noStageAtAllForm = new FormData()
    noStageAtAllForm.append('mode', 'create')
    noStageAtAllForm.append(
      'archive',
      new File([new Uint8Array(missingStageZip)], 'external-claude-skill.zip', { type: 'application/zip' }),
    )
    const noStageRes = await importSkillPackagePOST(
      new NextRequest('http://localhost:3000/api/batch-workflow/skills/import-package', {
        method: 'POST',
        body: noStageAtAllForm,
      }),
      { params: Promise.resolve({}) },
    )
    expect(noStageRes.status).toBe(400)
  })
})
