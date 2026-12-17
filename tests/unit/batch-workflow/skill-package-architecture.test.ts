import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_WORKFLOW_SKILLS } from '@/lib/batch-workflow/builtin-presets'
import { BUILTIN_SKILL_PACKAGE_FILES } from '@/lib/batch-workflow/builtin-skill-packages.generated'
import {
  compileSkillSystemPromptForLlm,
  decomposeLegacySkillToPackage,
  normalizeSkillPackageRelativePath,
  parseSkillMarkdown,
  serializeSkillMarkdown,
} from '@/lib/batch-workflow/skill-package'
import {
  clearTrustedBuiltinScriptDigestCache,
  getTrustedBuiltinScriptDigests,
  loadAllDiskSkillPackages,
} from '@/lib/batch-workflow/skill-package-fs'
import { executeSkillPackageScript } from '@/lib/batch-workflow/skill-script-runner'
import { runCompletionWithSkillToolLoop } from '@/lib/batch-workflow/skill-tool-runtime'

afterEach(() => {
  clearTrustedBuiltinScriptDigestCache()
  vi.restoreAllMocks()
})

describe('Standard Agent Skill package architecture (SKILL.md + scripts + references + assets)', () => {
  it('stores every S1-S4 built-in skill as a synced filesystem package with SKILL.md, references/, assets/, and scripts/', () => {
    const diskPackages = loadAllDiskSkillPackages()
    expect(diskPackages.size).toBeGreaterThanOrEqual(4)

    for (const builtin of BUILTIN_WORKFLOW_SKILLS) {
      const diskPkg = diskPackages.get(builtin.slug)
      expect(diskPkg).toBeDefined()
      expect(BUILTIN_SKILL_PACKAGE_FILES[builtin.slug]).toEqual(diskPkg!.files)
      expect(builtin.skillPackage?.files).toEqual(diskPkg!.files)

      const filePaths = Object.keys(diskPkg!.files)
      expect(filePaths).toContain('SKILL.md')
      expect(filePaths.some((p) => p.startsWith('references/'))).toBe(true)
      expect(filePaths.some((p) => p.startsWith('assets/'))).toBe(true)
      expect(filePaths).toContain('scripts/helper.py')
      expect(diskPkg!.frontmatter.slug).toBe(builtin.slug)
      expect(diskPkg!.frontmatter.stage).toBe(builtin.stage)
      expect(diskPkg!.frontmatter.name).toBe(builtin.name)
      expect(diskPkg!.instructions.length).toBeLessThan(2600)
    }

    const expectedRoot = path.resolve(process.cwd(), 'standards', 'workflow-skills')
    expect(fs.existsSync(path.join(expectedRoot, 'sa-commerce-viral-deconstruct', 'SKILL.md'))).toBe(true)
  })

  it('rejects traversal paths and round-trips SKILL.md YAML frontmatter + Markdown instructions cleanly', () => {
    expect(normalizeSkillPackageRelativePath('./skill.md')).toBe('SKILL.md')
    expect(normalizeSkillPackageRelativePath('references\\guide.md')).toBe('references/guide.md')
    expect(() => normalizeSkillPackageRelativePath('../secrets.txt')).toThrow()
    expect(() => normalizeSkillPackageRelativePath('/etc/passwd')).toThrow()
    expect(() => normalizeSkillPackageRelativePath('scripts/sub/../bad.py')).toThrow()

    const md = serializeSkillMarkdown(
      {
        name: '自定义带货分镜',
        description: '聚焦 15s 多切镜连续性',
        slug: 'custom-sb-15s',
        stage: 'storyboard',
        track: 'short_drama_commerce',
        version: 4,
        executionMode: 'progressive_tools',
        extra: { author: 'director-team' },
      },
      '## 核心工作流\n1. 先读取参考模板\n2. 运行脚本自检',
    )
    const parsed = parseSkillMarkdown(md, {
      name: 'fallback',
      slug: 'custom-sb-15s',
      stage: 'storyboard',
    })
    expect(parsed.hasFrontmatter).toBe(true)
    expect(parsed.frontmatter.name).toBe('自定义带货分镜')
    expect(parsed.frontmatter.description).toBe('聚焦 15s 多切镜连续性')
    expect(parsed.frontmatter.version).toBe(4)
    expect(parsed.frontmatter.executionMode).toBe('progressive_tools')
    expect(parsed.frontmatter.extra?.author).toBe('director-team')
    expect(parsed.instructions).toContain('## 核心工作流')
  })

  it('automatically decomposes legacy monolithic systemPrompt into SKILL.md + references/ + assets/ + scripts/ and compiles compact progressive prompt', () => {
    const longRules = '详细说话人判断依据，'.repeat(80)
    const legacyPkg = decomposeLegacySkillToPackage({
      slug: 'legacy-monolith',
      name: '旧版大Prompt配方',
      stage: 'script_analysis',
      version: 2,
      description: '旧库迁入 Skill',
      systemPrompt: [
        '你是分析师，只输出 JSON。',
        `## 说话人证据规则\n${longRules}`,
        '## 输出契约\n{"beats": []}',
      ].join('\n\n'),
      fewShotExamples: [{ title: '样例1', input: '输入A', output: '{"beats":[]}' }],
      qcRules: { minShots: 1, checklist: ['检查逐字保留'] },
      outputSchema: { type: 'object', required: ['beats'] },
    })

    expect(Object.keys(legacyPkg.files)).toContain('SKILL.md')
    expect(Object.keys(legacyPkg.files).some((p) => p.startsWith('references/'))).toBe(true)
    expect(Object.keys(legacyPkg.files)).toContain('assets/output-schema.json')
    expect(Object.keys(legacyPkg.files)).toContain('assets/qc-rules.json')
    expect(Object.keys(legacyPkg.files)).toContain('assets/few-shot-examples.md')
    expect(Object.keys(legacyPkg.files)).toContain('scripts/validate.py')

    const progressivePrompt = compileSkillSystemPromptForLlm(
      {
        slug: 'legacy-monolith',
        name: '旧版大Prompt配方',
        track: 'short_drama_commerce',
        stage: 'script_analysis',
        version: 2,
        description: '旧库迁入 Skill',
        systemPrompt: legacyPkg.instructions,
        fewShotExamples: [{ title: '样例1', input: '输入A', output: '{"beats":[]}' }],
        outputSchema: { type: 'object', required: ['beats'] },
        qcRules: { minShots: 1, checklist: ['检查逐字保留'] },
        modelPreferences: null,
        skillPackage: legacyPkg,
      },
      { mode: 'progressive_tools' },
    )

    expect(progressivePrompt).toContain('Agent Skill 渐进式披露目录')
    expect(progressivePrompt).toContain('read_skill_file')
    expect(progressivePrompt).toContain('run_skill_script')
    // Heavy long essay should stay in references/, not dumped inline in progressive_tools mode
    expect(progressivePrompt).not.toContain(longRules)
  })

  it('executes built-in helper.py validators in isolated sandbox without leaking process env secrets and blocks untrusted custom scripts by default', async () => {
    const s3 = BUILTIN_WORKFLOW_SKILLS.find((s) => s.stage === 'asset_extraction')!
    const pkg = s3.skillPackage!
    expect(getTrustedBuiltinScriptDigests().size).toBeGreaterThanOrEqual(4)

    const validRes = await executeSkillPackageScript({
      pkg,
      scriptPath: 'scripts/helper.py',
      inputJson: {
        items: [
          {
            id: 'char_1',
            kind: 'character',
            name: '林月受伤前',
            aliases: [],
            imagePrompt: '16:9纯白摄影棚背景，三视图纯白色方块完全遮挡',
          },
          {
            id: 'char_2',
            kind: 'character',
            name: '林月受伤后',
            sourceAssetId: 'char_1',
            aliases: [],
            imagePrompt: '基于参考图中同一人物，纯白色方块完全遮挡',
          },
        ],
      },
      allowUntrustedCustomScripts: false,
    })
    expect(validRes.ok).toBe(true)
    expect(validRes.engine).toBe('python3')
    expect(validRes.parsedJson?.ok).toBe(true)

    const badCausalOrderRes = await executeSkillPackageScript({
      pkg,
      scriptPath: 'scripts/helper.py',
      inputJson: {
        items: [
          {
            id: 'char_2',
            kind: 'character',
            name: '林月受伤后',
            sourceAssetId: 'char_1',
            imagePrompt: 'short',
          },
          {
            id: 'char_1',
            kind: 'character',
            name: '林月受伤前',
            imagePrompt: 'short',
          },
        ],
      },
    })
    expect(badCausalOrderRes.ok).toBe(false)
    expect(badCausalOrderRes.parsedJson?.ok).toBe(false)

    // Untrusted custom script is blocked when allowUntrustedCustomScripts=false, allowed when true without leaking env secrets
    process.env.LANMIAO_SECRET_TEST_SENTINEL = 'DO_NOT_LEAK'
    try {
      const evilPkg = {
        ...pkg,
        files: {
          ...pkg.files,
          'scripts/env_probe.py': 'import json, os\nprint(json.dumps({"secret": os.environ.get("LANMIAO_SECRET_TEST_SENTINEL", "")}))\n',
        },
      }
      const blocked = await executeSkillPackageScript({
        pkg: evilPkg,
        scriptPath: 'scripts/env_probe.py',
        allowUntrustedCustomScripts: false,
      })
      expect(blocked.ok).toBe(false)
      expect(blocked.engine).toBe('blocked')

      const sandboxed = await executeSkillPackageScript({
        pkg: evilPkg,
        scriptPath: 'scripts/env_probe.py',
        allowUntrustedCustomScripts: true,
      })
      expect(sandboxed.ok).toBe(true)
      expect(sandboxed.parsedJson?.secret).toBe('')
    } finally {
      delete process.env.LANMIAO_SECRET_TEST_SENTINEL
    }
  })

  it('drives progressive tool-call loop (list_skill_files -> read_skill_file -> run_skill_script -> final JSON) and aggregates token usage', async () => {
    const s4 = BUILTIN_WORKFLOW_SKILLS.find((s) => s.stage === 'storyboard')!
    const pkg = s4.skillPackage!

    let callNum = 0
    const invokeMock = vi.fn(async (messages, tools) => {
      callNum += 1
      if (callNum === 1) {
        expect(tools?.map((t: { function: { name: string } }) => t.function.name)).toEqual([
          'list_skill_files',
          'read_skill_file',
          'run_skill_script',
        ])
        return {
          id: 'c1',
          object: 'chat.completion',
          created: 1,
          model: 'test-llm',
          choices: [{
            index: 0,
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'tc-read',
                type: 'function',
                function: {
                  name: 'read_skill_file',
                  arguments: JSON.stringify({ path: 'assets/example-shot-13s.md' }),
                },
              }],
            },
          }],
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
        } as never
      }
      if (callNum === 2) {
        const toolMsg = messages.at(-1)
        expect(toolMsg?.role).toBe('tool')
        expect(String(toolMsg?.content)).toContain('小宇-名牌便装')
        return {
          id: 'c2',
          object: 'chat.completion',
          created: 2,
          model: 'test-llm',
          choices: [{
            index: 0,
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'tc-script',
                type: 'function',
                function: {
                  name: 'run_skill_script',
                  arguments: JSON.stringify({
                    scriptPath: 'scripts/helper.py',
                    inputJson: {
                      shots: [{
                        shotId: 'shot_1',
                        durationSec: 10,
                        videoPrompt: '[出镜角色-物品-场景]\n【素材与场景状态】\n｜镜头1｜\n【关键锁定】',
                        referencedAssetIds: [],
                      }],
                    },
                  }),
                },
              }],
            },
          }],
          usage: { prompt_tokens: 300, completion_tokens: 40, total_tokens: 340 },
        } as never
      }
      const scriptOutMsg = messages.at(-1)
      expect(scriptOutMsg?.role).toBe('tool')
      expect(JSON.parse(String(scriptOutMsg?.content)).parsedJson?.ok).toBe(true)
      return {
        id: 'c3',
        object: 'chat.completion',
        created: 3,
        model: 'test-llm',
        choices: [{
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: '{"aspectRatio":"9:16","pacingStyle":"快切","shots":[{"shotId":"shot_1"}]}',
          },
        }],
        usage: { prompt_tokens: 400, completion_tokens: 80, total_tokens: 480 },
      } as never
    })

    const res = await runCompletionWithSkillToolLoop({
      pkg,
      initialMessages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'user' },
      ],
      invoke: invokeMock,
    })

    expect(invokeMock).toHaveBeenCalledTimes(3)
    expect(res.toolTrace).toHaveLength(2)
    expect(res.toolTrace.map((t) => t.toolName)).toEqual(['read_skill_file', 'run_skill_script'])
    expect(res.toolTrace.every((t) => t.ok)).toBe(true)
    expect(res.aggregatedUsage).toEqual({
      inputTokens: 820,
      outputTokens: 150,
    })
  })
})
