// @vitest-environment happy-dom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import React, { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BatchItemDTO, WorkflowSkillDTO } from '@/lib/batch-workflow/types'

vi.mock('@/components/ui/icons', () => ({ AppIcon: () => null }))
vi.mock('@/components/frameos/ViewportDialogLayer', () => ({
  ViewportDialogLayer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

import { PackageStageControl } from '@/components/batch-workflow/PackageStageControl'

function makeSkill(overrides: Partial<WorkflowSkillDTO> = {}): WorkflowSkillDTO {
  return {
    id: 'sk-pkg-1',
    userId: 'ws-1',
    isBuiltin: false,
    slug: 'pkg-rewrite',
    name: '洗稿安装包',
    track: 'short_drama_commerce',
    stage: 'script_rewrite',
    version: 1,
    parentSkillId: null,
    changeNote: null,
    isDefault: false,
    description: null,
    systemPrompt: '主指令',
    fewShotExamples: [],
    outputSchema: null,
    modelPreferences: null,
    qcRules: null,
    persistedPackage: true,
    skillPackage: {
      dirName: 'pkg-rewrite',
      frontmatter: { name: '洗稿安装包', description: '测试', slug: 'pkg-rewrite', stage: 'script_rewrite' },
      instructions: '必读 references/v1.md。',
      skillMd: '---\nname: 洗稿安装包\nstage: script_rewrite\n---\n\n必读 references/v1.md。\n',
      files: {
        'SKILL.md': '---\nname: 洗稿安装包\nstage: script_rewrite\n---\n\n必读 references/v1.md。\n',
        'references/v1.md': 'v1 rule content',
        'references/optional.md': 'optional content',
      },
    },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeItem(overrides: Partial<BatchItemDTO> = {}): BatchItemDTO {
  return {
    id: 'item-1',
    batchRunId: 'run-1',
    index: 0,
    title: '条目1',
    inputPayload: {},
    currentStage: 'script_rewrite',
    status: 'waiting_review',
    stageStates: {
      script_analysis: { status: 'approved', skillSlug: 's1', skillVersion: 1 },
      script_rewrite: { status: 'waiting_review', skillSlug: 'pkg-rewrite', skillVersion: 1 },
      asset_extraction: { status: 'pending', skillSlug: '', skillVersion: 1 },
      storyboard: { status: 'pending', skillSlug: '', skillVersion: 1 },
      video_gen: { status: 'pending', skillSlug: '', skillVersion: 1 },
    },
    stageOutputs: {},
    revision: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  } as unknown as BatchItemDTO
}

describe('PackageStageControl state reset & missing required reference handling', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  })

  it('resets required/selected paths and draft input when switching skill version or item without unmounting', async () => {
    const onRun = vi.fn(async () => {})
    const skillV1 = makeSkill()
    const item1 = makeItem()

    await act(async () => {
      root.render(<PackageStageControl skill={skillV1} item={item1} manual onRun={onRun} />)
    })

    // Open modal and check optional file + type instruction
    await act(async () => {
      ;(container.querySelector('.is-package-report') as HTMLButtonElement).click()
    })
    const optionalBox = Array.from(container.querySelectorAll('input[type="checkbox"]'))[1] as HTMLInputElement
    await act(async () => {
      optionalBox.click()
    })
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(textarea, '旧版本补充说明')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // Switch to skill v2 without unmounting
    const skillV2 = makeSkill({
      version: 2,
      skillPackage: {
        dirName: 'pkg-rewrite',
        frontmatter: { name: '洗稿安装包', description: '测试', slug: 'pkg-rewrite', stage: 'script_rewrite' },
        instructions: '必读 references/v2.md。',
        skillMd: '---\nname: 洗稿安装包\nstage: script_rewrite\n---\n\n必读 references/v2.md。\n',
        files: {
          'SKILL.md': '---\nname: 洗稿安装包\nstage: script_rewrite\n---\n\n必读 references/v2.md。\n',
          'references/v2.md': 'v2 rule content',
          'references/extra.md': 'extra content',
        },
      },
    })
    await act(async () => {
      root.render(<PackageStageControl skill={skillV2} item={item1} manual onRun={onRun} />)
    })

    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('')
    const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('按安装包运行本阶段'),
    ) as HTMLButtonElement
    await act(async () => {
      runBtn.click()
    })
    expect(onRun).toHaveBeenCalledWith({
      packageAgentV2: {
        id: 'sk-pkg-1',
        version: 2,
        limit: 16,
        paths: ['references/v2.md'],
        instruction: '',
        replyTo: undefined,
      },
    })

    // Switch item -> modal closes and resets cleanly
    await act(async () => {
      root.render(<PackageStageControl skill={skillV2} item={makeItem({ id: 'item-2' })} manual onRun={onRun} />)
    })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('does not deadlock when SKILL.md declares missing or empty required files, and displays concurrent ask_user questions', async () => {
    const onRun = vi.fn(async () => {})
    const skillWithMissing = makeSkill({
      skillPackage: {
        dirName: 'pkg-rewrite',
        frontmatter: { name: '洗稿安装包', description: '测试', slug: 'pkg-rewrite', stage: 'script_rewrite' },
        instructions: '必读 references/exists.md、references/missing.md 与 references/empty.md。',
        skillMd: '---\nname: 洗稿安装包\nstage: script_rewrite\n---\n\n必读 references/exists.md、references/missing.md 与 references/empty.md。\n',
        files: {
          'SKILL.md': '---\nname: 洗稿安装包\nstage: script_rewrite\n---\n\n必读 references/exists.md、references/missing.md 与 references/empty.md。\n',
          'references/exists.md': 'valid reference',
          'references/empty.md': '   ',
        },
      },
    })

    await act(async () => {
      root.render(<PackageStageControl skill={skillWithMissing} item={makeItem()} manual onRun={onRun} />)
    })
    await act(async () => {
      ;(container.querySelector('.is-package-report') as HTMLButtonElement).click()
    })

    const alertText = container.querySelector('[role="alert"]')?.textContent || ''
    expect(alertText).toContain('references/missing.md')
    expect(alertText).toContain('references/empty.md')

    const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('按安装包运行本阶段'),
    ) as HTMLButtonElement
    await act(async () => {
      runBtn.click()
    })
    expect(onRun).toHaveBeenCalledWith({
      packageAgentV2: expect.objectContaining({
        paths: ['references/exists.md'],
      }),
    })

    // Also verify multiple concurrent ask_user questions are rendered without dropping secondary ones
    const itemWithMultiQuestions = makeItem({
      stageOutputs: {
        packageReports: {
          script_rewrite: {
            skillId: 'sk-pkg-1',
            version: 1,
            hash: 'h',
            preloaded: ['SKILL.md', 'references/exists.md'],
            events: [],
            issues: [],
            turns: [],
            requests: 2,
            limit: 16,
            instruction: '',
            question: { id: 'q-1', text: '第1段是否保留原品牌？', action: 'chunk_1', inputHash: 'h1' },
            questions: [
              { id: 'q-1', text: '第1段是否保留原品牌？', action: 'chunk_1', inputHash: 'h1' },
              { id: 'q-2', text: '第2段角色称呼是否统一？', action: 'chunk_2', inputHash: 'h2' },
            ],
          },
        },
      },
    })
    await act(async () => {
      root.render(<PackageStageControl skill={skillWithMissing} item={itemWithMultiQuestions} manual onRun={onRun} />)
    })
    await act(async () => {
      ;(container.querySelector('.is-package-report') as HTMLButtonElement).click()
    })
    const dialogText = container.querySelector('[role="dialog"]')?.textContent || ''
    expect(dialogText).toContain('第1段是否保留原品牌？')
    expect(dialogText).toContain('第2段角色称呼是否统一？')
  })
})
