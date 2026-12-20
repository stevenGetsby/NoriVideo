import { Prisma, type FrameosMaterial } from '@prisma/client'
import type { AuthSession } from '@/lib/api-auth'
import { projectReadScopeWhere, getWorkspaceActor } from '@/lib/collaboration/access'
import { mayTrash } from '@/lib/account/member-controls'
import { generationSource } from './generation-source'
import { canTrashMaterial, inheritedMaterialSource } from './material-inherit'
import { characterVoiceMaterialId } from './character-voice-reference'
import { findBoundCharacterVoices } from './character-voice-service'
import { workflowClipConflicts } from './workflow-clip-conflicts'
import { findCanvasMaterialsReferences } from '@/lib/canvas/material-reference-guard'

type Media = Pick<FrameosMaterial, 'id' | 'type' | 'source' | 'metadata' | 'status' | 'storageKey' | 'resultUrl'>
type Tx = Prisma.TransactionClient
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const visual = (m: Media) => m.type === 'image' || m.type === 'video'

// Never infer workflow ownership from a client label or from the toolbox source alone.
export async function workflowMediaLinks(tx: Tx, userId: string, materials: Media[]) {
  const candidates = materials.filter(m => visual(m) && m.source === 'toolbox')
  const links = new Map<string, string[]>()
  if (!candidates.length) return links
  const rows = await tx.frameosToolboxAsset.findMany({
    where: { userId, materialId: { in: candidates.map(m => m.id) } },
    select: { id: true, materialId: true, source: true, params: true },
  })
  for (const row of rows) {
    if (!row.materialId || generationSource(row) !== 'batch_workflow') continue
    links.set(row.materialId, [...(links.get(row.materialId) || []), row.id])
  }
  for (const m of candidates) {
    if (object(m.metadata).originType === 'workflow-export' && !links.has(m.id)) links.set(m.id, [])
  }
  return links
}

// S3 and S5 keep alternatives inline. Only their selected (or effective fallback)
// output is live. Other inputs, references and exported results remain protected.
export function visitCurrentWorkflow(input: unknown, outputs: unknown, visit: (token: string, stage: string) => void) {
  function walk(value: unknown, stage: string) {
    if (typeof value === 'string' && value) visit(value, stage)
    else if (value && typeof value === 'object') for (const child of Object.values(value)) walk(child, stage)
  }
  walk(input, '工作流输入')
  for (const [key, value] of Object.entries(object(outputs))) {
    const images = key === 'asset_extraction'
    if (!images && key !== 'video_gen') {
      walk(value, key === 'storyboard' ? 'S4 分镜' : '工作流')
      continue
    }
    const stage = images ? 'S3 资产' : 'S5 视频'
    const field = images ? 'items' : 'shots'
    const { [field]: entries, ...rest } = object(value)
    walk(rest, stage)
    for (const entry of list(entries)) {
      const { [images ? 'versions' : 'takes']: history, ...current } = object(entry)
      walk(current, stage)
      const versions = list(history)
      const index = current[images ? 'selectedVersionIndex' : 'selectedTakeIndex']
      const selected = typeof index === 'number' ? versions[index] : null
      const fallback = () => [...versions].reverse().find(v => object(v).status === 'ready' || (images && object(v).status === 'reused'))
      if (selected) walk(selected, stage)
      else {
        // The editor falls back to the last attempt, while canvas playback
        // can still use the last ready result if the latest attempt failed.
        walk(versions.at(-1), stage)
        walk(fallback(), stage)
      }
    }
  }
}

export async function mediaConflicts(tx: Tx, session: AuthSession, userId: string, materials: Media[], links: Map<string, string[]>) {
  const rows = materials.filter(visual)
  const conflicts = new Map<string, string>()
  if (!rows.length) return conflicts
  const tokens = new Map<string, Set<string>>()
  const hold = (token: unknown, reason: string) => {
    if (typeof token !== 'string') return
    for (const id of tokens.get(token) || []) if (!conflicts.has(id)) conflicts.set(id, reason)
  }
  for (const m of rows) {
    for (const token of [m.id, m.storageKey, m.resultUrl, ...(links.get(m.id) || [])]) {
      if (!token) continue
      const ids = tokens.get(token) || new Set<string>()
      ids.add(m.id)
      tokens.set(token, ids)
    }
    const meta = object(m.metadata)
    if (meta.characterId || meta.lookOf || characterVoiceMaterialId(meta)) {
      conflicts.set(m.id, '素材仍关联角色、造型或音色，请先解除绑定或更换。')
    }
  }
  const projects = await tx.project.findMany({ where: projectReadScopeWhere(session), select: { id: true, name: true } })
  const names = new Map(projects.map(p => [p.id, p.name]))
  const label = (id: string) => names.has(id) ? `作品「${names.get(id)}」` : '其他作品'
  const covers = await tx.project.findMany({ where: { userId, coverImageKey: { not: null } }, select: { id: true, coverImageKey: true } })
  for (const p of covers) hold(p.coverImageKey, `${label(p.id)}正在使用该封面，请先更换。`)
  const related = await tx.frameosMaterial.findMany({
    where: { userId, deletedAt: null, OR: [
      { metadata: { path: '$.lookOf', not: Prisma.AnyNull } },
      { metadata: { path: '$.inheritedFrom.materialId', not: Prisma.AnyNull } },
    ] }, select: { metadata: true, projectId: true },
  })
  for (const m of related) {
    hold(object(m.metadata).lookOf, '角色仍有绑定造型，请先解除关联。')
    hold(inheritedMaterialSource(m.metadata)?.materialId, `${label(m.projectId)}继承了该素材，请先移除引用。`)
  }
  // Bound memory even for projects with large scripts and many takes.
  let after: string | undefined
  while (conflicts.size < rows.length) {
    const items: { id: string; inputPayload: unknown; stageOutputs: unknown; batchRun: { projectId: string } }[] = await tx.batchItem.findMany({
      where: { batchRun: { userId, deletedAt: null }, ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, inputPayload: true, stageOutputs: true, batchRun: { select: { projectId: true } } },
      orderBy: { id: 'asc' }, take: 40,
    })
    for (const item of items) {
      visitCurrentWorkflow(item.inputPayload, item.stageOutputs, (token, stage) => {
        if (tokens.has(token)) hold(token, `${label(item.batchRun.projectId)}的${stage}正在使用该素材，请先替换或移除引用。`)
      })
    }
    if (items.length < 40) break
    after = items[items.length - 1].id
  }
  return conflicts
}

// Apply before cursor pagination so a page of protected items cannot hide later results.
export async function unusedMaterialIds(tx: Tx, session: AuthSession, userId: string, where: Prisma.FrameosMaterialWhereInput) {
  const materials = await tx.frameosMaterial.findMany({ where: { AND: [where, { userId, deletedAt: null }] },
    select: { id: true, projectId: true, personalOwnerId: true, type: true, source: true, metadata: true, status: true, storageKey: true, resultUrl: true } })
  const actor = getWorkspaceActor(session)
  const links = await workflowMediaLinks(tx, userId, materials)
  const candidates = materials.filter(m => mayTrash(actor, m) && canTrashMaterial({ ...m, businessSource: links.has(m.id) ? 'batch_workflow' : undefined }))
  const held = await mediaConflicts(tx, session, userId, candidates, links)
  const audio = candidates.filter(m => m.type === 'audio')
  for (let start = 0; start < audio.length; start += 200) {
    const batch = audio.slice(start, start + 200)
    const clips = await workflowClipConflicts(tx, userId, batch)
    const voices = await findBoundCharacterVoices(tx, userId, batch.map(m => m.id))
    for (const [id, reason] of [...clips, ...voices]) held.set(id, reason)
  }
  const remaining = candidates.filter(m => !held.has(m.id))
  const canvases = await findCanvasMaterialsReferences(tx, userId, remaining)
  return remaining.filter(m => !canvases.get(m.id)?.referenced).map(m => m.id)
}
