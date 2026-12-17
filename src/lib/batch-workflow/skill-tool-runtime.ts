import type OpenAI from 'openai'
import type { ChatMessage } from '@/lib/llm/types'
import { getCompletionContent } from '@/lib/llm/completion-parts'
import {
  classifySkillPackagePath,
  hasProgressiveSkillResources,
  listSkillPackageEntries,
  normalizeSkillPackageRelativePath,
  SKILL_MD_FILENAME,
} from './skill-package'
import { executeSkillPackageScript, type SkillScriptExecutionResult } from './skill-script-runner'
import type { WorkflowSkillPackage } from './types'

const MAX_TOOL_TURNS = 4
const MAX_READ_CHARS = 16_000

export const WORKFLOW_SKILL_LLM_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'list_skill_files',
      description: '列出当前 Agent Skill 目录中的所有可用文件（SKILL.md、references/ 参考文档、assets/ 模板与 Schema、scripts/ 可执行脚本及其他文件）。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_skill_file',
      description: '按需读取当前 Skill 目录内的具体文件内容（例如 references/ 中的详细规范或 assets/ 中的提示词模板与 JSON Schema）。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Skill 目录内的相对路径，如 references/speaker-evidence-rules.md 或 assets/turnaround-templates.md',
          },
          startLine: {
            type: 'integer',
            description: '可选：起始行号（从 1 开始）',
          },
          endLine: {
            type: 'integer',
            description: '可选：结束行号（含）',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_skill_script',
      description: '运行当前 Skill scripts/ 目录下的可执行脚本（如 scripts/helper.py）以校验阶段 JSON 结构、时长守恒或资产引用一致性。',
      parameters: {
        type: 'object',
        properties: {
          scriptPath: {
            type: 'string',
            description: '脚本相对路径，例如 scripts/helper.py',
          },
          inputJson: {
            type: 'object',
            description: '传给脚本标准输入的 JSON 对象（如待校验的阶段产出 JSON）',
          },
          args: {
            type: 'array',
            items: { type: 'string' },
            description: '可选命令行参数列表',
          },
        },
        required: ['scriptPath'],
      },
    },
  },
]

export interface SkillToolCallTraceEntry {
  turn: number
  toolName: string
  argsSummary: string
  ok: boolean
  durationMs: number
}

function parseJsonToolArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

function sliceLinesAndCap(content: string, startLine?: unknown, endLine?: unknown): {
  text: string
  truncated: boolean
  totalLines: number
} {
  const lines = content.split('\n')
  const totalLines = lines.length
  const s = typeof startLine === 'number' && Number.isFinite(startLine) ? Math.max(1, Math.floor(startLine)) : 1
  const e = typeof endLine === 'number' && Number.isFinite(endLine)
    ? Math.max(s, Math.min(totalLines, Math.floor(endLine)))
    : totalLines
  let text = lines.slice(s - 1, e).join('\n')
  let truncated = false
  if (text.length > MAX_READ_CHARS) {
    text = `${text.slice(0, MAX_READ_CHARS)}\n...[truncated at ${MAX_READ_CHARS} chars]`
    truncated = true
  }
  return { text, truncated, totalLines }
}

export async function executeSkillToolCall(
  toolCall: OpenAI.Chat.Completions.ChatCompletionMessageToolCall,
  ctx: {
    pkg: WorkflowSkillPackage
    allowUntrustedCustomScripts?: boolean
  },
): Promise<{
  toolCallId: string
  toolName: string
  outputText: string
  ok: boolean
  durationMs: number
}> {
  const startedAt = Date.now()
  if (toolCall.type !== 'function' || !toolCall.function) {
    return {
      toolCallId: toolCall.id,
      toolName: 'unknown',
      outputText: JSON.stringify({ ok: false, error: 'Unsupported tool call type' }),
      ok: false,
      durationMs: Date.now() - startedAt,
    }
  }

  const name = toolCall.function.name
  const args = parseJsonToolArgs(toolCall.function.arguments)

  if (name === 'list_skill_files') {
    const entries = listSkillPackageEntries(ctx.pkg).map((entry) => ({
      path: entry.path,
      category: entry.category,
      chars: entry.content.length,
      summary: entry.summary || '',
    }))
    return {
      toolCallId: toolCall.id,
      toolName: name,
      outputText: JSON.stringify({
        ok: true,
        dirName: ctx.pkg.dirName,
        files: entries,
      }, null, 2),
      ok: true,
      durationMs: Date.now() - startedAt,
    }
  }

  if (name === 'read_skill_file') {
    const rawPath = typeof args.path === 'string' ? args.path : ''
    try {
      const relPath = normalizeSkillPackageRelativePath(rawPath)
      const content = ctx.pkg.files[relPath]
      if (typeof content !== 'string') {
        return {
          toolCallId: toolCall.id,
          toolName: name,
          outputText: JSON.stringify({
            ok: false,
            error: `Skill 目录中不存在文件：${relPath}`,
            availableFiles: Object.keys(ctx.pkg.files),
          }, null, 2),
          ok: false,
          durationMs: Date.now() - startedAt,
        }
      }
      const sliced = sliceLinesAndCap(content, args.startLine, args.endLine)
      return {
        toolCallId: toolCall.id,
        toolName: name,
        outputText: JSON.stringify({
          ok: true,
          path: relPath,
          category: classifySkillPackagePath(relPath),
          totalLines: sliced.totalLines,
          truncated: sliced.truncated,
          content: sliced.text,
        }, null, 2),
        ok: true,
        durationMs: Date.now() - startedAt,
      }
    } catch (err) {
      return {
        toolCallId: toolCall.id,
        toolName: name,
        outputText: JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : '非法路径',
        }),
        ok: false,
        durationMs: Date.now() - startedAt,
      }
    }
  }

  if (name === 'run_skill_script') {
    const scriptPath = typeof args.scriptPath === 'string' ? args.scriptPath : ''
    const result: SkillScriptExecutionResult = await executeSkillPackageScript({
      pkg: ctx.pkg,
      scriptPath,
      inputJson: args.inputJson,
      args: Array.isArray(args.args) ? args.args.map((v) => String(v)) : undefined,
      allowUntrustedCustomScripts: ctx.allowUntrustedCustomScripts,
    })
    return {
      toolCallId: toolCall.id,
      toolName: name,
      outputText: JSON.stringify(result, null, 2),
      ok: result.ok,
      durationMs: Date.now() - startedAt,
    }
  }

  return {
    toolCallId: toolCall.id,
    toolName: name,
    outputText: JSON.stringify({
      ok: false,
      error: `未知工具：${name}。可用工具：list_skill_files, read_skill_file, run_skill_script`,
    }),
    ok: false,
    durationMs: Date.now() - startedAt,
  }
}

export function shouldAttachSkillTools(pkg: WorkflowSkillPackage): boolean {
  if (pkg.frontmatter.executionMode === 'inline') return false
  if (pkg.frontmatter.executionMode === 'progressive_tools') return true
  return hasProgressiveSkillResources(pkg)
}

export async function runCompletionWithSkillToolLoop(params: {
  pkg: WorkflowSkillPackage
  initialMessages: ChatMessage[]
  allowUntrustedCustomScripts?: boolean
  maxToolTurns?: number
  invoke: (
    messages: ChatMessage[],
    tools?: OpenAI.Chat.Completions.ChatCompletionTool[],
  ) => Promise<OpenAI.Chat.Completions.ChatCompletion>
}): Promise<{
  completion: OpenAI.Chat.Completions.ChatCompletion
  aggregatedUsage?: { inputTokens: number; outputTokens: number }
  toolTrace: SkillToolCallTraceEntry[]
}> {
  const maxTurns = Math.max(1, Math.min(MAX_TOOL_TURNS, params.maxToolTurns ?? MAX_TOOL_TURNS))
  const attachTools = shouldAttachSkillTools(params.pkg)
  const messages: ChatMessage[] = [...params.initialMessages]
  const toolTrace: SkillToolCallTraceEntry[] = []
  let inputTokens = 0
  let outputTokens = 0
  let sawUsage = false

  const recordTurnUsage = (completion: OpenAI.Chat.Completions.ChatCompletion) => {
    const rawUsage = completion.usage
    if (!rawUsage) return
    sawUsage = true
    inputTokens += Number(rawUsage.prompt_tokens) || 0
    outputTokens += Number(rawUsage.completion_tokens) || 0
  }

  let currentCompletion = await params.invoke(
    messages,
    attachTools ? WORKFLOW_SKILL_LLM_TOOLS : undefined,
  )
  recordTurnUsage(currentCompletion)

  for (let turn = 1; turn <= maxTurns; turn += 1) {
    const msg = currentCompletion.choices?.[0]?.message
    const toolCalls = msg?.tool_calls
    if (!Array.isArray(toolCalls) || toolCalls.length === 0) {
      return {
        completion: currentCompletion,
        ...(sawUsage ? { aggregatedUsage: { inputTokens, outputTokens } } : {}),
        toolTrace,
      }
    }

    messages.push({
      role: 'assistant',
      content: msg?.content ?? null,
      tool_calls: toolCalls,
    })

    for (const tc of toolCalls) {
      const executed = await executeSkillToolCall(tc, {
        pkg: params.pkg,
        allowUntrustedCustomScripts: params.allowUntrustedCustomScripts,
      })
      toolTrace.push({
        turn,
        toolName: executed.toolName,
        argsSummary: tc.type === 'function' ? (tc.function.arguments || '').slice(0, 160) : '',
        ok: executed.ok,
        durationMs: executed.durationMs,
      })
      messages.push({
        role: 'tool',
        tool_call_id: executed.toolCallId,
        content: executed.outputText,
      })
    }

    const isLastPossibleToolTurn = turn === maxTurns
    if (isLastPossibleToolTurn) {
      messages.push({
        role: 'user',
        content: '已完成 Skill 资源读取与校验，请立即基于已获取的规范与检查结果输出最终合法的单一 JSON 对象（不要再调用工具）。',
      })
    }

    currentCompletion = await params.invoke(
      messages,
      isLastPossibleToolTurn ? undefined : WORKFLOW_SKILL_LLM_TOOLS,
    )
    recordTurnUsage(currentCompletion)
  }

  // Fallback safeguard if a model returned empty content right after tools
  if (!getCompletionContent(currentCompletion).trim()) {
    messages.push({
      role: 'user',
      content: '请直接输出最终完整合法 JSON 对象，不要解释。',
    })
    currentCompletion = await params.invoke(messages, undefined)
    recordTurnUsage(currentCompletion)
  }

  return {
    completion: currentCompletion,
    ...(sawUsage ? { aggregatedUsage: { inputTokens, outputTokens } } : {}),
    toolTrace,
  }
}

export function findPreferredValidatorScriptPath(pkg: WorkflowSkillPackage): string | null {
  const candidates = ['scripts/helper.py', 'scripts/validate.py', 'scripts/helper.mjs', 'scripts/validate.mjs']
  for (const c of candidates) {
    if (typeof pkg.files[c] === 'string') return c
  }
  const firstScript = Object.keys(pkg.files).find((k) => (
    k !== SKILL_MD_FILENAME && k.startsWith('scripts/') && /\.(?:py|mjs|js)$/i.test(k)
  ))
  return firstScript || null
}
