import { calls, digest, inspect } from '../skill-agent/runtime.mjs'
import { convert } from '../skill-agent/artifacts.mjs'
import { requiredReferences } from './stage-engine'
import { hasProgressiveSkillResources } from './skill-package'
import type { WorkflowSkillDTO, BatchItemDTO, WorkflowStage } from './types'

export type PackageAudit = {
  skillId: string
  version: number
  hash: string
  preloaded: string[]
  events: string[]
  issues: string[]
  turns: { action: string; text: string; inputHash: string; modelKey: string; truncated?: boolean }[]
  question?: { id: string; text: string; action: string; inputHash: string }
  answers?: Record<string, string>
  requests: number
  limit: number
  instruction: string
}
export type PackageSession = {
  audit: PackageAudit
  prompt: string
  files: Record<string, string>
  stopped: boolean
  cache: Map<string, PackageAudit['turns'][number]>
}
const sessions = new WeakMap<WorkflowSkillDTO, PackageSession>()
export const currentPackageSession = (skill?: WorkflowSkillDTO | null) =>
  skill ? sessions.get(skill) : undefined
export function preparePackageSession(
  skill: WorkflowSkillDTO | null,
  stage: WorkflowStage,
  request: unknown,
  actor: string,
  previous?: PackageAudit,
) {
  if (request === undefined) return null
  const options = request as {
    id: string
    version: number
    paths: string[]
    instruction?: string
    replyTo?: string
    limit: number
  }
  const pkg = skill?.skillPackage
  if (
    process.env.WORKFLOW_PACKAGE_AGENT_ACTOR !== actor ||
    !actor ||
    !skill?.persistedPackage ||
    !process.env.WORKFLOW_PACKAGE_AGENT_IDS?.split(',').includes(skill.id) ||
    !pkg ||
    skill.stage !== stage ||
    !['script_rewrite', 'asset_extraction', 'storyboard'].includes(stage) ||
    !hasProgressiveSkillResources(pkg) ||
    !options ||
    options.id !== skill.id ||
    options.version !== skill.version
  )
    throw Error('安装包版本或账号未获启用，请检查当前项目的 Skill 绑定。')
  if (
    !Number.isInteger(options.limit) ||
    options.limit < 1 ||
    options.limit > 48 ||
    !Array.isArray(options.paths) ||
    options.paths.length > 256 ||
    typeof options.instruction !== 'string' ||
    options.instruction.length > 4000
  )
    throw Error('安装包执行参数无效')
  const files = pkg.files
  const required = requiredReferences(pkg.instructions || files['SKILL.md'])
  const preloaded = Array.from(new Set(['SKILL.md', ...required, ...options.paths]))
  const body = preloaded
    .map((path) => {
      if (typeof path !== 'string' || !Object.hasOwn(files, path) || !files[path].trim())
        throw Error('预载资料不存在或为空：' + path)
      return `【${path}】\n${files[path]}`
    })
    .join('\n')
  if (body.length > 200000) throw Error('预载资料超过 20 万字符，请调整选项，不会截断文件。')
  const audit: PackageAudit = {
    skillId: skill.id,
    version: skill.version,
    hash: inspect(files).hash,
    preloaded,
    events: [],
    issues: [],
    turns: [],
    requests: 0,
    limit: options.limit,
    instruction: options.instruction,
  }
  const cache: PackageSession['cache'] = new Map()
  if (options.replyTo) {
    if (
      !previous?.question ||
      previous.question.id !== options.replyTo ||
      previous.hash !== audit.hash ||
      previous.skillId !== skill.id ||
      previous.version !== skill.version ||
      !options.instruction.trim() ||
      options.limit <= previous.requests ||
      digest(previous.preloaded) !== digest(preloaded)
    )
      throw Error('问题已过期、配置变化或预算不足，请重新打开阶段。')
    for (const turn of previous.turns) if (!turn.truncated) cache.set(turn.inputHash, turn)
    audit.instruction = previous.instruction
    audit.requests = previous.requests
    audit.turns = [...previous.turns]
    audit.answers = { ...previous.answers, [previous.question.inputHash]: options.instruction }
    audit.events = [...previous.events, '收到答复：' + options.instruction]
  }
  const session = {
    audit,
    cache,
    files,
    stopped: false,
    prompt: `${body}\n可用资料 ${JSON.stringify(Object.keys(files))}\n只允许只读工具。需要时单独输出 {"tool":"read_skill_file","args":{"path":"资料路径"}} 或 list_skill_files、search_skill_files(query)。禁止执行脚本。请遵照本批场次、输出契约和确认稿。需要确认时用 ask_user(question)。\n人工补充要求：${audit.instruction}`,
  }
  sessions.set(skill, session)
  return session
}
export function packagePrompt(session: PackageSession, system: string) {
  const main = session.files['SKILL.md']
  const instructions = main.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '').trim()
  return (
    (instructions && system.includes(instructions)
      ? system.replace(instructions, '（见下方原始 SKILL.md）')
      : system) +
    '\n' +
    session.prompt
  )
}
export async function runPackageRequest(
  session: PackageSession,
  action: string,
  user: string,
  invoke: (user: string) => Promise<{
    text: string
    modelKey: string
    usage?: { inputTokens: number; outputTokens: number }
    chargedCostCny?: number
    truncated?: boolean
  }>,
  requestIdentity = '',
) {
  const { audit, files } = session
  let context = user,
    cost = 0,
    inputTokens = 0,
    outputTokens = 0
  try {
    for (let turn = 0; turn < 8; turn++) {
      const inputHash = digest([action, requestIdentity, context])
      const saved = session.cache.get(inputHash)
      if (session.stopped || (!saved && audit.requests >= audit.limit))
        throw Error('安装包已暂停或达到阶段调用上限，未切换到其他 Skill。')
      if (!saved) audit.requests++
      const result = saved ? { ...saved, chargedCostCny: 0, usage: undefined } : await invoke(context)
      if (saved) {
        session.cache.delete(inputHash)
        audit.events.push(`${action} · 复用已完成的请求`)
      }
      cost += result.chargedCostCny ?? 0
      inputTokens += result.usage?.inputTokens ?? 0
      outputTokens += result.usage?.outputTokens ?? 0
      if (!saved)
        audit.turns.push({
          action,
          text: result.text,
          inputHash,
          modelKey: result.modelKey,
          ...(result.truncated ? { truncated: true } : {}),
        })
      if (result.truncated) throw Error('模型返回被截断，请减少单批内容。')
      const list = calls({ content: result.text })
      if (!list.length) {
        const body = result.text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')
        if (!body.startsWith('{')) throw Error('原始成果已保留，尚未提供此阶段所需的结构化数据。')
        const json = JSON.parse(body) as Record<string, unknown>
        if (Array.isArray(json.shots))
          for (const shot of json.shots) {
            if (Array.isArray(shot.negativeConstraints)) {
              if (!shot.negativeConstraints.every((v: unknown) => typeof v === 'string' && v.trim()))
                throw Error('镜头限制格式不完整，请检查原文。')
              audit.events.push(
                `${action} · 镜 ${shot.shotIndex} 保留 ${shot.negativeConstraints.length} 条限制`,
              )
              shot.negativeConstraints = shot.negativeConstraints.join('；')
            } else if (shot.negativeConstraints != null && typeof shot.negativeConstraints !== 'string')
              throw Error('镜头限制类型不支持，已保留原文。')
          }
        if (Array.isArray(json.items))
          for (const a of json.items)
            if (a.kind === 'character' && !a.voiceProfile && typeof a.voiceTone === 'string')
              a.voiceProfile = a.voiceTone
        return { json, modelKey: result.modelKey, usage: { inputTokens, outputTokens }, chargedCostCny: cost }
      }
      if (list.length > 32) throw Error('单轮文件调用过多')
      const responses = []
      for (const { tool, args = {} } of list) {
        const { path, query, question } = args
        let value: unknown
        if (tool === 'read_skill_file' && typeof path === 'string' && Object.hasOwn(files, path))
          value = files[path]
        else if (tool === 'list_skill_files') value = Object.keys(files)
        else if (tool === 'search_skill_files' && typeof query === 'string' && query.trim())
          value = Object.keys(files).filter((k) => files[k].includes(query))
        else if (tool === 'ask_user' && typeof question === 'string') {
          const answer = audit.answers?.[inputHash]
          if (answer) value = answer
          else {
            audit.question ??= { id: crypto.randomUUID(), text: question, action, inputHash }
            throw Error('等待安装包答复')
          }
        } else throw Error('工具未授权或文件不存在：' + tool)
        audit.events.push(`${action} · ${tool} ${path ?? query ?? ''}`)
        responses.push({ tool, args, value })
      }
      context += `\n上轮资料请求的结果：${JSON.stringify(responses)}\n资料已提供，请继续当前批次。`
      if (context.length > 400000) throw Error('单批资料超过上下文上限，已停止。')
    }
    throw Error('单批超过八轮调用，已停止。')
  } catch (e) {
    session.stopped = true
    throw e
  }
}
export function auditStage(
  session: PackageSession,
  stage: WorkflowStage,
  output: unknown,
  item: BatchItemDTO,
) {
  const upstream = item.stageOutputs
  const project = { scenes: upstream.script_rewrite?.scenes, items: upstream.asset_extraction?.items }
  const result = convert(stage, output, project)
  session.audit.events.push(`阶段成果 · ${stage} 结构检查完成，${result.issues.length} 项提示`)
  session.audit.issues.push(...result.issues)
  return session.audit
}
