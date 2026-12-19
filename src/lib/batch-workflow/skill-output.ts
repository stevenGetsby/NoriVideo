import { uniqueKeys } from './skill-artifact'
import type { WorkflowStage } from './types'

// Only final stage rows are adaptable. Planning, questions, tools, reviews and
// revisions keep their own protocols, even in a package that uses tables.
const contracts = {
  script_rewrite: { key: 'scenes', fields: ['sceneIndex', 'location', 'beat', 'visualAction', 'durationSec'] },
  asset_extraction: { key: 'items', fields: ['id', 'kind', 'name', 'imagePrompt'] },
  storyboard: { key: 'shots', fields: ['shotId', 'sceneIndex', 'durationSec', 'videoPrompt'] },
}
const aliases: Record<string, string> = {
  场号: 'sceneIndex',
  来源场号: 'sceneIndex',
  结束场号: 'sceneEndIndex',
  地点: 'location',
  节拍: 'beat',
  画面动作: 'visualAction',
  对白: 'dialogue',
  台词: 'dialogue',
  旁白: 'voiceover',
  资产ID: 'id',
  类型: 'kind',
  名称: 'name',
  图片提示词: 'imagePrompt',
  声线: 'voiceProfile',
  说明: 'description',
  镜头ID: 'shotId',
  镜号: 'shotIndex',
  时长: 'durationSec',
  '时长(秒)': 'durationSec',
  '时长（秒）': 'durationSec',
  视频提示词: 'videoPrompt',
  景别: 'shotType',
  运镜: 'cameraMovement',
  引用资产ID: 'referencedAssetIds',
  负向约束: 'negativeConstraints',
  标题: 'title',
}
const optional = {
  scenes: ['sourceBeatId', 'dialogue', 'voiceover', 'onscreenText', 'highlightNote', 'sfxOrMusic', 'title'],
  items: ['sourceAssetId', 'voiceProfile', 'roleOrUsage', 'description'],
  shots: [
    'sceneEndIndex',
    'shotIndex',
    'title',
    'shotType',
    'cameraMovement',
    'referencedAssetIds',
    'negativeConstraints',
    'inputMode',
    'visualDescription',
    'dialogue',
    'voiceover',
  ],
} as const
const reserved = [
  'tool',
  'tools',
  'toolCalls',
  'tool_calls',
  'function_call',
  'calls',
  '__proto__',
  'constructor',
  'prototype',
]
export class PackageFormatError extends Error {}

function cells(line: string) {
  const row = line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
  return row.split(/(?<!\\)\|/).map((v) =>
    v
      .trim()
      .replace(/\\\|/g, '|')
      .replace(/<br\s*\/?>/gi, '\n'),
  )
}
function field(key: string, value: string) {
  if (['sceneIndex', 'sceneEndIndex', 'shotIndex', 'durationSec'].includes(key)) {
    const number = key === 'durationSec' ? value.replace(/\s*(?:秒|s)$/i, '') : value
    if (
      !/^\d+(?:\.\d+)?$/.test(number) ||
      !Number.isFinite(Number(number)) ||
      Number(number) <= 0 ||
      (key !== 'durationSec' && !Number.isSafeInteger(Number(number)))
    )
      throw new PackageFormatError(`表格 ${key} 必须为有效正数。`)
    return Number(number)
  }
  if (key === 'referencedAssetIds') {
    if (!value) return []
    let ids: unknown
    try {
      ids = value.startsWith('[') ? JSON.parse(value) : value.split(/[,，、]/).map((s) => s.trim())
    } catch {
      throw new PackageFormatError('引用资产 ID 列表格式不完整。')
    }
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id.trim()))
      throw new PackageFormatError('引用资产 ID 必须是字符串列表。')
    return ids
  }
  if (key === 'kind')
    return (
      new Map([
        ['角色', 'character'],
        ['人物', 'character'],
        ['场景', 'location'],
        ['道具', 'prop'],
      ]).get(value) ?? value
    )
  return value
}

// Recognise only explicit, numbered sections with one named field per line.
// Never infer IDs or order from a heading, or merge prose into the previous field.
function sectionRows(body: string, key: string, fields: string[], allowed: Set<string>) {
  const labels = key === 'shots' ? '镜头|分镜|Shot' : key === 'scenes' ? '场景|Scene' : '资产|素材|Asset'
  const header = new RegExp(`^#{1,6}\\s+(?:${labels})\\s*#?\\d+\\s*$`, 'i')
  const lines = body.split(/\r?\n/)
  if (!header.test(lines[0])) return
  const rows: Record<string, unknown>[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    if (header.test(line)) {
      rows.push({})
      continue
    }
    const match = /^(?:[-*+]\s+)?(?:\*\*)?([\p{L}0-9_（）()]+)(?:\*\*)?\s*[:：]\s*(.+)$/u.exec(line.trim())
    const name = match && (Object.hasOwn(aliases, match[1]) ? aliases[match[1]] : match[1])
    const row = rows[rows.length - 1]
    if (
      !match ||
      !name ||
      !allowed.has(name) ||
      Object.hasOwn(row, name) ||
      (fields.includes(name) && !match[2].trim())
    )
      throw new PackageFormatError(`第 ${rows.length} 节的字段重复、未知或不完整，已保留原文。`)
    row[name] = field(name, match[2].trim())
  }
  return rows
}

export function adaptStageRows(stage: WorkflowStage, action: string, raw: string) {
  if (!Object.hasOwn(contracts, stage) || !new RegExp(`^batch-workflow\\.${stage}(?:\\.chunk_\\d+)?$`).test(action))
    return
  const { key, fields } = contracts[stage as keyof typeof contracts]
  const body = raw
    .trim()
    .replace(/^```(?:markdown|md|json)\s*\n([\s\S]*?)\n```$/i, '$1')
    .trim()
  if (body.startsWith('<') || /(?:DSML｜｜|DSML\|\|)/.test(body)) return
  const allowed = new Set([...fields, ...optional[key as keyof typeof optional]])
  let rows: unknown, format: string
  if (body.startsWith('{')) {
    // Leave envelopes, tools, and syntax recovery to the original protocols.
    if (body.length > 400000) return
    let row: Record<string, unknown>
    try {
      row = JSON.parse(body)
    } catch {
      return
    }
    if (fields.some((f) => !Object.hasOwn(row, f)) || Object.keys(row).some((k) => !allowed.has(k))) return
    if (!uniqueKeys(body)) throw new PackageFormatError('单条 JSON 包含重复字段。')
    rows = [row]
    format = '单条 JSON'
  } else if (body.length > 400000) throw new PackageFormatError('成果超过适配上限，已保留原始返回。')
  else if (body.startsWith('#')) {
    rows = sectionRows(body, key, fields, allowed)
    if (!rows) return
    format = 'Markdown 分节'
  } else if (body.startsWith('[')) {
    try {
      rows = JSON.parse(body)
    } catch {
      throw new PackageFormatError('JSON 行列表不完整，已保留原文。')
    }
    if (!uniqueKeys(body)) throw new PackageFormatError('JSON 行包含重复字段。')
    format = 'JSON 数组'
  } else {
    const lines = body.split(/\r?\n/)
    if (!lines[0].includes('|') || !/^\s*\|?\s*:?-{3,}/.test(lines[1] ?? '')) return
    const headers = cells(lines[0]).map((h) => (Object.hasOwn(aliases, h) ? aliases[h] : h))
    const divider = cells(lines[1])
    if (
      divider.length !== headers.length ||
      !divider.every((d) => /^:?-{3,}:?$/.test(d)) ||
      new Set(headers).size !== headers.length ||
      headers.some((h) => !allowed.has(h)) ||
      fields.some((f) => !headers.includes(f))
    )
      throw new PackageFormatError(`表格列重复、未知或缺少必填字段，请核对 ${fields.join('、')}。`)
    rows = lines.slice(2).map((line, index) => {
      const values = cells(line)
      if (values.length !== headers.length || headers.some((h, i) => fields.includes(h) && !values[i]))
        throw new PackageFormatError(`表格第 ${index + 1} 条数据缺列或缺少必填值。`)
      return Object.fromEntries(
        headers.flatMap((h, i) => (values[i] || h === 'referencedAssetIds' ? [[h, field(h, values[i])]] : [])),
      )
    })
    format = 'Markdown 表格'
  }
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.some(
      (row) =>
        !row ||
        typeof row !== 'object' ||
        Array.isArray(row) ||
        reserved.some((k) => Object.hasOwn(row, k)) ||
        fields.some((f) => !Object.hasOwn(row, f)),
    )
  )
    throw new PackageFormatError(`未找到完整的 ${key} 数据行，请核对返回内容。`)
  return {
    json: { [key]: rows } as Record<string, unknown>,
    event: `${format} → ${key} · ${rows.length} 条，原文已保留`,
  }
}
