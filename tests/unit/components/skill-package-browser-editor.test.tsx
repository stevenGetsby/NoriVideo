// @vitest-environment happy-dom
import React, { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowSkillDTO } from '@/lib/batch-workflow/types'

vi.mock('@/components/ui/icons', () => ({ AppIcon: () => null }))
vi.mock('@/components/frameos/ViewportDialogLayer', () => ({
  ViewportDialogLayer: ({ children }: { children: ReactNode }) => <div data-testid="dialog-layer">{children}</div>,
}))
vi.mock('@/lib/ui/feedback', () => ({ confirmAction: vi.fn(async () => true) }))
vi.mock('@/lib/api-fetch', () => ({
  apiFetch: vi.fn(),
}))

import { apiFetch } from '@/lib/api-fetch'
import { SkillLibraryModal } from '@/components/batch-workflow/SkillLibraryModal'
import { SkillPackageBrowserEditor } from '@/components/batch-workflow/skill-studio/SkillPackageBrowserEditor'
import {
  parseContentDispositionFilename,
  SkillPackageUploadControl,
  type SkillPackageImportResult,
} from '@/components/batch-workflow/skill-studio/SkillPackageUploadControl'

function attachWebkitRelativePath(file: File, relativePath: string): File {
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
  })
  return file
}

function makeSkillDto(overrides: Partial<WorkflowSkillDTO> = {}): WorkflowSkillDTO {
  return {
    id: 'sk-custom-1',
    userId: 'user-1',
    isBuiltin: false,
    slug: 'my-commerce-skill',
    name: '带货分镜测试 Skill',
    track: 'short_drama_commerce',
    stage: 'storyboard',
    version: 1,
    parentSkillId: null,
    changeNote: '初始创建',
    isDefault: false,
    description: '测试描述',
    systemPrompt: '原始核心指令',
    fewShotExamples: [],
    outputSchema: null,
    modelPreferences: null,
    qcRules: null,
    skillPackage: {
      dirName: 'my-commerce-skill',
      frontmatter: {
        name: '带货分镜测试 Skill',
        description: '测试描述',
        slug: 'my-commerce-skill',
        stage: 'storyboard',
      },
      instructions: '原始核心指令',
      skillMd: '---\nname: 带货分镜测试 Skill\nstage: storyboard\n---\n\n原始核心指令\n',
      files: {
        'SKILL.md': '---\nname: 带货分镜测试 Skill\nstage: storyboard\n---\n\n原始核心指令\n',
      },
    },
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  }
}

describe('SkillPackageBrowserEditor & SkillPackageUploadControl', () => {
  let root: Root | null = null

  afterEach(async () => {
    if (root) {
      const target = root
      root = null
      await act(async () => target.unmount())
    }
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  it('renders grouped Agent Skill directory tree, supports adding/editing files, and test-runs scripts/helper.py', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const initialFiles: Record<string, string> = {
      'SKILL.md': '---\nname: "S4 分镜"\n---\n\n核心指令',
      'references/spec.md': '# 规则',
      'assets/schema.json': '{"type":"object"}',
      'scripts/helper.py': 'print("{\\"ok\\": true}")',
    }
    let currentFiles = { ...initialFiles }
    const onChangeFiles = vi.fn((next: Record<string, string>) => {
      currentFiles = next
    })
    const onNotify = vi.fn()

    const renderWithFiles = async (files: Record<string, string>) => {
      await act(async () => {
        root!.render(
          <SkillPackageBrowserEditor
            skillId="builtin-skill:sb-seedance-fast-commerce"
            dirName="sb-seedance-fast-commerce"
            files={files}
            onChangeFiles={onChangeFiles}
            onNotify={onNotify}
          />,
        )
      })
    }

    await renderWithFiles(currentFiles)
    expect(document.body.textContent).toContain('SKILL.md（元数据 + 核心指令）')
    expect(document.body.textContent).toContain('references/（按需参考文档）')
    expect(document.body.textContent).toContain('assets/（模板 / Schema / 范例）')
    expect(document.body.textContent).toContain('scripts/（可执行脚本）')

    // Click +ref to add a reference file
    const addRefBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === '+ref')!
    await act(async () => addRefBtn.click())
    expect(onChangeFiles).toHaveBeenCalled()
    expect(Object.keys(currentFiles)).toContain('references/custom-guide.md')
    await renderWithFiles(currentFiles)

    // Switch to scripts/helper.py and execute test run
    vi.mocked(apiFetch).mockResolvedValueOnce(
      Response.json({
        result: {
          ok: true,
          scriptPath: 'scripts/helper.py',
          exitCode: 0,
          engine: 'python3',
          durationMs: 12,
          stdout: '{"ok": true, "shotCount": 1}',
          stderr: '',
          parsedJson: { ok: true, shotCount: 1 },
        },
      }),
    )

    const scriptRow = Array.from(document.body.querySelectorAll('.wf-mono')).find((el) => el.textContent === 'scripts/helper.py')!
    await act(async () => {
      scriptRow.parentElement!.click()
    })

    const runBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === '运行脚本')!
    await act(async () => runBtn.click())

    expect(apiFetch).toHaveBeenCalledWith(
      '/api/batch-workflow/skills/builtin-skill%3Asb-seedance-fast-commerce/run-script',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(document.body.textContent).toContain('[PASS · engine=python3 · exit=0')
    expect(document.body.textContent).toContain('"shotCount": 1')
  })

  it('imports a .zip skill archive in mode=parse, syncs editor files + frontmatter metadata, displays summary/warnings, and exports .zip', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const onChangeFiles = vi.fn()
    const onImportPackage = vi.fn()
    const onNotify = vi.fn()

    await act(async () => {
      root!.render(
        <SkillPackageBrowserEditor
          skillId="sk-custom-1"
          dirName="old-skill"
          files={{ 'SKILL.md': '# 旧指令' }}
          stage="storyboard"
          onChangeFiles={onChangeFiles}
          onImportPackage={onImportPackage}
          onNotify={onNotify}
        />,
      )
    })

    // Toggle open the import control from toolbar
    const openImportBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="wf-skill-pkg-open-import"]')!
    expect(openImportBtn).not.toBeNull()
    await act(async () => openImportBtn.click())

    expect(document.body.textContent).toContain('my-skill/ ├── SKILL.md（必需） ├── scripts/ ├── references/ └── assets/')

    const importedFiles = {
      'SKILL.md': '---\nname: "爆款短剧分镜包"\ndescription: "六段式防穿帮"\nstage: storyboard\n---\n\n导入后的核心分镜指令\n',
      'scripts/validate.py': 'print("ok")',
      'references/continuity.md': '# 防穿帮细则',
      'assets/schema.json': '{"type":"object"}',
    }
    vi.mocked(apiFetch).mockResolvedValueOnce(
      Response.json({
        mode: 'parse',
        skillPackage: {
          dirName: 'viral-storyboard-pkg',
          frontmatter: {
            name: '爆款短剧分镜包',
            description: '六段式防穿帮',
            slug: 'viral-storyboard-pkg',
            stage: 'storyboard',
          },
          instructions: '导入后的核心分镜指令',
          skillMd: importedFiles['SKILL.md'],
          files: importedFiles,
        },
        summary: {
          dirName: 'viral-storyboard-pkg',
          fileCount: 4,
          totalBytes: 2048,
          scriptPaths: ['scripts/validate.py'],
          referencePaths: ['references/continuity.md'],
          assetPaths: ['assets/schema.json'],
          warnings: ['包含自定义可执行脚本：工作流自动运行时默认禁用未授信脚本执行，仅在手动确认试运行时可启用'],
        },
      }),
    )

    const zipInput = document.body.querySelector<HTMLInputElement>('[data-testid="wf-skill-pkg-zip-input"]')!
    const zipFile = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'viral-storyboard-pkg.zip', {
      type: 'application/zip',
    })
    Object.defineProperty(zipInput, 'files', { value: [zipFile], configurable: true })
    await act(async () => {
      zipInput.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(apiFetch).toHaveBeenCalledTimes(1)
    const [reqUrl, reqInit] = vi.mocked(apiFetch).mock.calls[0]!
    expect(reqUrl).toBe('/api/batch-workflow/skills/import-package')
    expect(reqInit?.method).toBe('POST')
    // Must NOT manually set Content-Type so browser attaches multipart boundary
    expect(reqInit?.headers).toBeUndefined()
    const sentForm = reqInit?.body as FormData
    expect(sentForm).toBeInstanceOf(FormData)
    expect(sentForm.get('mode')).toBe('parse')
    expect(sentForm.get('stage')).toBe('storyboard')
    expect((sentForm.get('archive') as File)?.name).toBe('viral-storyboard-pkg.zip')

    expect(onChangeFiles).toHaveBeenCalledWith(importedFiles)
    expect(onImportPackage).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'parse',
        skillPackage: expect.objectContaining({
          dirName: 'viral-storyboard-pkg',
          instructions: '导入后的核心分镜指令',
        }),
      }),
    )
    // Displays summary & warning banner
    expect(document.body.querySelector('[data-testid="wf-skill-pkg-import-summary"]')?.textContent).toContain('viral-storyboard-pkg/')
    expect(document.body.querySelector('[data-testid="wf-skill-pkg-import-summary"]')?.textContent).toContain('4 个文件')
    expect(document.body.querySelector('[data-testid="wf-skill-pkg-import-warnings"]')?.textContent).toContain('包含自定义可执行脚本')

    // Test exporting .zip via GET /api/batch-workflow/skills/[skillId]/export-package
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-skill-zip')
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.mocked(apiFetch).mockResolvedValueOnce(
      new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': "attachment; filename=\"viral-storyboard-pkg.zip\"; filename*=UTF-8''viral-storyboard-pkg.zip",
        },
      }),
    )

    const exportBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="wf-skill-pkg-export-zip"]')!
    await act(async () => exportBtn.click())

    expect(apiFetch).toHaveBeenLastCalledWith(
      '/api/batch-workflow/skills/sk-custom-1/export-package',
      { method: 'GET' },
    )
    expect(createObjectUrlSpy).toHaveBeenCalled()
    expect(onNotify).toHaveBeenCalledWith('已导出标准 Skill 包「viral-storyboard-pkg.zip」', 'success')
    createObjectUrlSpy.mockRestore()
    revokeObjectUrlSpy.mockRestore()
  })

  it('supports direct local folder webkitdirectory upload, Drag & Drop directory tree via webkitGetAsEntry, and client preflight guards', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const onImported = vi.fn()
    const onNotify = vi.fn()

    await act(async () => {
      root!.render(
        <SkillPackageUploadControl
          mode="parse"
          stage="script_rewrite"
          onImported={onImported}
          onNotify={onNotify}
        />,
      )
    })

    // 1. Guard: oversized .zip (> 2MB) is blocked client-side with friendly message
    const zipInput = document.body.querySelector<HTMLInputElement>('[data-testid="wf-skill-pkg-zip-input"]')!
    const hugeZip = new File([new Uint8Array(2 * 1024 * 1024 + 16)], 'too-big.zip', { type: 'application/zip' })
    Object.defineProperty(zipInput, 'files', { value: [hugeZip], configurable: true })
    await act(async () => {
      zipInput.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(apiFetch).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid="wf-skill-pkg-upload-error"]')?.textContent).toContain('超过 2MB 上限')

    // 2. Folder picker (<input webkitdirectory />) filters .DS_Store and sends files + paths
    vi.mocked(apiFetch).mockResolvedValueOnce(
      Response.json({
        mode: 'parse',
        skillPackage: {
          dirName: 'my-local-skill',
          files: {
            'SKILL.md': '---\nname: 本地目录Skill\n---\n\n目录指令',
            'references/guide.md': '# 指南',
          },
        },
        summary: {
          dirName: 'my-local-skill',
          fileCount: 2,
          totalBytes: 120,
          scriptPaths: [],
          referencePaths: ['references/guide.md'],
          assetPaths: [],
          warnings: [],
        },
      }),
    )

    const dirInput = document.body.querySelector<HTMLInputElement>('[data-testid="wf-skill-pkg-dir-input"]')!
    const fSkillMd = attachWebkitRelativePath(
      new File(['---\nname: 本地目录Skill\n---\n\n目录指令'], 'SKILL.md', { type: 'text/markdown' }),
      'my-local-skill/SKILL.md',
    )
    const fGuide = attachWebkitRelativePath(
      new File(['# 指南'], 'guide.md', { type: 'text/markdown' }),
      'my-local-skill/references/guide.md',
    )
    const fDsStore = attachWebkitRelativePath(
      new File(['junk'], '.DS_Store', { type: 'application/octet-stream' }),
      'my-local-skill/.DS_Store',
    )
    Object.defineProperty(dirInput, 'files', { value: [fSkillMd, fGuide, fDsStore], configurable: true })
    await act(async () => {
      dirInput.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(apiFetch).toHaveBeenCalledTimes(1)
    const folderForm = vi.mocked(apiFetch).mock.calls[0]![1]?.body as FormData
    expect(folderForm.get('archive')).toBeNull()
    expect(folderForm.getAll('paths')).toEqual([
      'my-local-skill/SKILL.md',
      'my-local-skill/references/guide.md',
    ])
    expect(folderForm.getAll('files')).toHaveLength(2)

    // 3. Drag & Drop folder using DataTransferItem.webkitGetAsEntry() recursive reader
    vi.mocked(apiFetch).mockClear()
    vi.mocked(apiFetch).mockResolvedValueOnce(
      Response.json({
        mode: 'parse',
        skillPackage: {
          dirName: 'dragged-skill',
          files: {
            'SKILL.md': '---\nname: 拖拽目录Skill\n---\n\n拖拽核心指令',
            'scripts/check.py': 'print("{}")',
          },
        },
        summary: {
          dirName: 'dragged-skill',
          fileCount: 2,
          totalBytes: 98,
          scriptPaths: ['scripts/check.py'],
          referencePaths: [],
          assetPaths: [],
          warnings: [],
        },
      }),
    )

    const makeFileEntry = (name: string, content: string) => ({
      isFile: true,
      isDirectory: false,
      name,
      file: (cb: (f: File) => void) => cb(new File([content], name, { type: 'text/plain' })),
    })
    const makeDirEntry = (name: string, children: unknown[]) => {
      let readCount = 0
      return {
        isFile: false,
        isDirectory: true,
        name,
        createReader: () => ({
          readEntries: (cb: (batch: unknown[]) => void) => {
            readCount += 1
            cb(readCount === 1 ? children : [])
          },
        }),
      }
    }

    const rootDirEntry = makeDirEntry('dragged-skill', [
      makeFileEntry('SKILL.md', '---\nname: 拖拽目录Skill\n---\n\n拖拽核心指令'),
      makeDirEntry('scripts', [makeFileEntry('check.py', 'print("{}")')]),
      makeDirEntry('__pycache__', [makeFileEntry('check.cpython-311.pyc', 'binary')]),
    ])

    const dropzone = document.body.querySelector<HTMLDivElement>('[data-testid="wf-skill-pkg-dropzone"]')!
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: {
        files: [],
        items: [
          {
            kind: 'file',
            webkitGetAsEntry: () => rootDirEntry,
          },
        ],
      },
    })
    await act(async () => {
      dropzone.dispatchEvent(dropEvent)
      // Flush microtasks from async directory entry reader
      await new Promise((r) => setTimeout(r, 10))
    })

    expect(apiFetch).toHaveBeenCalledTimes(1)
    const droppedForm = vi.mocked(apiFetch).mock.calls[0]![1]?.body as FormData
    expect(droppedForm.getAll('paths')).toEqual([
      'dragged-skill/SKILL.md',
      'dragged-skill/scripts/check.py',
    ])
    expect(onImported).toHaveBeenCalledTimes(2)
    expect(parseContentDispositionFilename("attachment; filename*=UTF-8''%E5%88%86%E9%95%9C-skill.zip", 'fallback')).toBe('分镜-skill.zip')
  })

  it('integrates one-click Skill package upload (mode=create) and replace/export in SkillLibraryModal', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const existingSkill = makeSkillDto()
    const createdFromZip = makeSkillDto({
      id: 'sk-imported-99',
      slug: 'uploaded-s2-skill',
      name: '上传入库的S2洗稿包',
      stage: 'script_rewrite',
      systemPrompt: '来自压缩包的S2核心指令',
      skillPackage: {
        dirName: 'uploaded-s2-skill',
        frontmatter: {
          name: '上传入库的S2洗稿包',
          description: '支持渐进读取',
          slug: 'uploaded-s2-skill',
          stage: 'script_rewrite',
        },
        instructions: '来自压缩包的S2核心指令',
        skillMd: '---\nname: 上传入库的S2洗稿包\nstage: script_rewrite\n---\n\n来自压缩包的S2核心指令\n',
        files: {
          'SKILL.md': '---\nname: 上传入库的S2洗稿包\nstage: script_rewrite\n---\n\n来自压缩包的S2核心指令\n',
          'references/hook-rules.md': '# 前3秒钩子细则',
        },
      },
    })

    let skillsState = [existingSkill]
    const onChanged = vi.fn(async () => {
      skillsState = [existingSkill, createdFromZip]
    })
    const onSkillSaved = vi.fn(async (_sk: WorkflowSkillDTO) => {})
    const onNotify = vi.fn()

    const renderModal = async () => {
      await act(async () => {
        root!.render(
          <SkillLibraryModal
            open
            skills={skillsState}
            templates={[]}
            onClose={vi.fn()}
            onChanged={onChanged}
            onSkillSaved={onSkillSaved}
            onNotify={onNotify}
          />,
        )
      })
    }

    await renderModal()

    // Click prominent "上传 Skill 包" button next to "新建"
    const uploadEntryBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="wf-studio-upload-skill-package"]')!
    expect(uploadEntryBtn).not.toBeNull()
    await act(async () => uploadEntryBtn.click())

    expect(document.body.querySelector('[data-testid="wf-studio-quick-upload-panel"]')).not.toBeNull()

    // Upload a .zip package in mode='create'
    const importResult: SkillPackageImportResult = {
      mode: 'create',
      skillPackage: createdFromZip.skillPackage!,
      summary: {
        dirName: 'uploaded-s2-skill',
        fileCount: 2,
        totalBytes: 640,
        scriptPaths: [],
        referencePaths: ['references/hook-rules.md'],
        assetPaths: [],
        warnings: ['已自动忽略 __MACOSX 元数据文件'],
      },
      skill: createdFromZip,
    }
    vi.mocked(apiFetch).mockResolvedValueOnce(Response.json(importResult, { status: 201 }))

    const zipInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="wf-studio-quick-upload-panel"] [data-testid="wf-skill-pkg-zip-input"]',
    )!
    const archiveFile = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'uploaded-s2-skill.zip', {
      type: 'application/zip',
    })
    Object.defineProperty(zipInput, 'files', { value: [archiveFile], configurable: true })
    await act(async () => {
      zipInput.dispatchEvent(new Event('change', { bubbles: true }))
    })

    const createCall = vi.mocked(apiFetch).mock.calls.find(([url]) => url === '/api/batch-workflow/skills/import-package')
    expect(createCall).toBeDefined()
    const createForm = createCall![1]?.body as FormData
    expect(createForm.get('mode')).toBe('create')
    expect(createForm.get('stage')).toBe('storyboard')
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(onSkillSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'sk-imported-99' }))

    await renderModal()

    // Newly created skill is selected and its summary + warnings banner is displayed
    expect(document.body.textContent).toContain('已上传并创建 Skill「上传入库的S2洗稿包」')
    expect(document.body.textContent).toContain('已自动忽略 __MACOSX 元数据文件')
    expect(document.body.querySelector('[data-testid="wf-studio-replace-package"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="wf-studio-export-zip"]')).not.toBeNull()
  })
})
