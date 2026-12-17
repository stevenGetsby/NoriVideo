import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { normalizeSkillPackageRelativePath } from './skill-package'
import { getTrustedBuiltinScriptDigests, sha256Text } from './skill-package-fs'
import type { WorkflowSkillPackage } from './types'

const ALLOWED_SCRIPT_EXT_RE = /\.(?:py|mjs|js)$/i
const DEFAULT_SCRIPT_TIMEOUT_MS = 5_000
const MAX_SCRIPT_TIMEOUT_MS = 15_000
const MAX_OUTPUT_BYTES = 32_768
const MAX_ARGS = 16
const MAX_ARG_LEN = 512

export interface SkillScriptExecutionResult {
  ok: boolean
  scriptPath: string
  exitCode: number | null
  stdout: string
  stderr: string
  parsedJson: Record<string, unknown> | null
  engine: 'python3' | 'node' | 'blocked'
  durationMs: number
  error?: string
}

function appendBounded(current: string, chunk: Buffer): string {
  if (current.length >= MAX_OUTPUT_BYTES) return current
  const addition = chunk.toString('utf8')
  const remaining = MAX_OUTPUT_BYTES - current.length
  return addition.length > remaining ? `${current}${addition.slice(0, remaining)}\n...[truncated]` : `${current}${addition}`
}

function tryParseJson(stdout: string): Record<string, unknown> | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

export function isTrustedSkillScript(scriptContent: string): boolean {
  const digests = getTrustedBuiltinScriptDigests()
  return digests.has(sha256Text(scriptContent))
}

function sanitizeArgs(rawArgs?: string[]): string[] {
  if (!Array.isArray(rawArgs)) return []
  return rawArgs
    .slice(0, MAX_ARGS)
    .map((arg) => (typeof arg === 'string' ? arg.slice(0, MAX_ARG_LEN) : String(arg).slice(0, MAX_ARG_LEN)))
    .filter((arg) => !arg.includes('\0'))
}

function resolvePythonBinary(): string {
  return process.env.WORKFLOW_SKILL_PYTHON_BIN?.trim() || 'python3'
}

export async function executeSkillPackageScript(params: {
  pkg: WorkflowSkillPackage
  scriptPath: string
  inputJson?: unknown
  args?: string[]
  /** Allow executing user-modified scripts not matching `standards/workflow-skills/` SHA-256 digests. */
  allowUntrustedCustomScripts?: boolean
  timeoutMs?: number
}): Promise<SkillScriptExecutionResult> {
  const startedAt = Date.now()
  let normalizedPath = ''
  try {
    normalizedPath = normalizeSkillPackageRelativePath(params.scriptPath)
  } catch (err) {
    return {
      ok: false,
      scriptPath: String(params.scriptPath || ''),
      exitCode: null,
      stdout: '',
      stderr: '',
      parsedJson: null,
      engine: 'blocked',
      durationMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : '非法脚本路径',
    }
  }

  if (!normalizedPath.startsWith('scripts/') || !ALLOWED_SCRIPT_EXT_RE.test(normalizedPath)) {
    return {
      ok: false,
      scriptPath: normalizedPath,
      exitCode: null,
      stdout: '',
      stderr: '',
      parsedJson: null,
      engine: 'blocked',
      durationMs: Date.now() - startedAt,
      error: '只允许执行 scripts/ 目录下的 .py、.mjs 或 .js 脚本。',
    }
  }

  const scriptContent = params.pkg.files[normalizedPath]
  if (typeof scriptContent !== 'string') {
    return {
      ok: false,
      scriptPath: normalizedPath,
      exitCode: null,
      stdout: '',
      stderr: '',
      parsedJson: null,
      engine: 'blocked',
      durationMs: Date.now() - startedAt,
      error: `Skill 包中不存在脚本文件：${normalizedPath}`,
    }
  }

  const allowCustom = params.allowUntrustedCustomScripts === true || process.env.ALLOW_CUSTOM_WORKFLOW_SKILL_SCRIPTS === '1'
  if (!allowCustom && !isTrustedSkillScript(scriptContent)) {
    return {
      ok: false,
      scriptPath: normalizedPath,
      exitCode: null,
      stdout: '',
      stderr: '',
      parsedJson: null,
      engine: 'blocked',
      durationMs: Date.now() - startedAt,
      error: '自定义可执行脚本需超级管理员权限（super_admin）或开启沙箱许可，或复用官方内置脚本校验器。',
    }
  }

  const isPython = normalizedPath.toLowerCase().endsWith('.py')
  const timeoutMs = Math.max(500, Math.min(MAX_SCRIPT_TIMEOUT_MS, params.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS))
  const safeArgs = sanitizeArgs(params.args)
  const tmpRoot = await mkdtemp(path.join(tmpdir(), 'lanmiao-skill-script-'))

  try {
    // Materialize Skill directory cleanly inside ephemeral temp dir (no app repo secrets exposed)
    for (const [relPath, fileContent] of Object.entries(params.pkg.files)) {
      const targetPath = path.resolve(tmpRoot, relPath)
      if (!targetPath.startsWith(`${tmpRoot}${path.sep}`)) continue
      await mkdir(path.dirname(targetPath), { recursive: true })
      await writeFile(targetPath, fileContent, 'utf8')
    }

    const scriptAbsPath = path.resolve(tmpRoot, normalizedPath)
    const cleanEnv: NodeJS.ProcessEnv = {
      NODE_ENV: process.env.NODE_ENV || 'production',
      PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      PYTHONUTF8: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      HOME: tmpRoot,
      TMPDIR: tmpRoot,
    }

    const stdinPayload = params.inputJson === undefined
      ? ''
      : (typeof params.inputJson === 'string' ? params.inputJson : JSON.stringify(params.inputJson))

    const runProcess = (command: string, commandArgs: string[], engine: 'python3' | 'node') =>
      new Promise<SkillScriptExecutionResult>((resolve) => {
        let stdout = ''
        let stderr = ''
        let settled = false
        let timedOut = false

        const child = spawn(command, commandArgs, {
          cwd: tmpRoot,
          env: cleanEnv,
          stdio: ['pipe', 'pipe', 'pipe'],
        })

        const timer = setTimeout(() => {
          timedOut = true
          try {
            child.kill('SIGKILL')
          } catch {
            // ignore
          }
        }, timeoutMs)

        child.stdout.on('data', (chunk: Buffer) => {
          stdout = appendBounded(stdout, chunk)
        })
        child.stderr.on('data', (chunk: Buffer) => {
          stderr = appendBounded(stderr, chunk)
        })

        child.on('error', (spawnErr) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve({
            ok: false,
            scriptPath: normalizedPath,
            exitCode: null,
            stdout,
            stderr: stderr || spawnErr.message,
            parsedJson: null,
            engine,
            durationMs: Date.now() - startedAt,
            error: spawnErr.message,
          })
        })

        child.on('close', (code) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          const parsedJson = tryParseJson(stdout)
          resolve({
            ok: !timedOut && code === 0,
            scriptPath: normalizedPath,
            exitCode: code,
            stdout: stdout.trim(),
            stderr: timedOut ? `${stderr}\n[timeout after ${timeoutMs}ms]`.trim() : stderr.trim(),
            parsedJson,
            engine,
            durationMs: Date.now() - startedAt,
            ...(timedOut ? { error: `脚本执行超时（>${timeoutMs}ms）` } : {}),
          })
        })

        if (stdinPayload) {
          child.stdin.write(stdinPayload)
        }
        child.stdin.end()
      })

    if (isPython) {
      return await runProcess(resolvePythonBinary(), ['-I', '-B', scriptAbsPath, ...safeArgs], 'python3')
    }

    const permissionFlag = process.allowedNodeEnvironmentFlags.has('--permission')
      ? '--permission'
      : '--experimental-permission'
    return await runProcess(
      process.execPath,
      [permissionFlag, `--allow-fs-read=${tmpRoot}`, scriptAbsPath, ...safeArgs],
      'node',
    )
  } finally {
    await rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
  }
}
