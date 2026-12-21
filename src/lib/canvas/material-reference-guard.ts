import type { Prisma } from '@prisma/client'

export type CanvasMaterialReferenceCounts = {
  currentCanvases: number
  workflowTemplates: number
  historySnapshots: number
}

export type CanvasMaterialReferenceSummary = {
  referenced: boolean
  counts: CanvasMaterialReferenceCounts
}

export type DeletableCanvasMaterialIdentity = {
  id: string
  resultUrl: string | null
  storageKey: string | null
}

type CanvasReferenceRow = {
  id: string
  nodes: Array<{
    data: unknown
    studioDocument: { document: unknown } | null
  }>
  snapshots?: Array<{
    id: string
    document: unknown
    studioDocuments: Array<{ document: unknown }>
  }>
}

type WorkflowReferenceRow = {
  id: string
  nodes: unknown
  edges: unknown
  studioDocuments: Array<{ document: unknown }>
}

/**
 * Material ids can appear at several depths (the selected node value,
 * generation history, referenceMaterialIds, or a 3D studio scene). Keep the
 * detector shape-agnostic so adding another durable JSON field cannot silently
 * make deletion unsafe.
 */
export function jsonContainsExactString(value: unknown, target: string): boolean {
  if (value === target) return true
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some((item) => jsonContainsExactString(item, target))
  return Object.values(value as Record<string, unknown>)
    .some((item) => jsonContainsExactString(item, target))
}

function jsonContainsAnyExactString(value: unknown, targets: Set<string>): boolean {
  if (typeof value === 'string') return targets.has(value)
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some((item) => jsonContainsAnyExactString(item, targets))
  return Object.values(value as Record<string, unknown>)
    .some((item) => jsonContainsAnyExactString(item, targets))
}

export function summarizeCanvasMaterialReferences(
  materialIdentity: string | readonly string[],
  canvases: CanvasReferenceRow[],
  templates: WorkflowReferenceRow[],
): CanvasMaterialReferenceSummary {
  const targets = new Set((typeof materialIdentity === 'string' ? [materialIdentity] : materialIdentity)
    .map((value) => value.trim())
    .filter(Boolean))
  const currentCanvasIds = new Set<string>()
  const historySnapshotIds = new Set<string>()
  const workflowTemplateIds = new Set<string>()

  for (const canvas of canvases) {
    const currentReferenced = canvas.nodes.some((node) => (
      jsonContainsAnyExactString(node.data, targets)
      || jsonContainsAnyExactString(node.studioDocument?.document, targets)
    ))
    if (currentReferenced) currentCanvasIds.add(canvas.id)

    for (const snapshot of canvas.snapshots ?? []) {
      if (
        jsonContainsAnyExactString(snapshot.document, targets)
        || snapshot.studioDocuments.some((document) => jsonContainsAnyExactString(document.document, targets))
      ) {
        historySnapshotIds.add(snapshot.id)
      }
    }
  }

  for (const template of templates) {
    if (
      jsonContainsAnyExactString(template.nodes, targets)
      || jsonContainsAnyExactString(template.edges, targets)
      || template.studioDocuments.some((document) => jsonContainsAnyExactString(document.document, targets))
    ) {
      workflowTemplateIds.add(template.id)
    }
  }

  const counts = {
    currentCanvases: currentCanvasIds.size,
    workflowTemplates: workflowTemplateIds.size,
    historySnapshots: historySnapshotIds.size,
  }
  return {
    referenced: counts.currentCanvases > 0 || counts.workflowTemplates > 0,
    counts,
  }
}

/**
 * Read canvas references owned by this workspace. Account
 * uploads are usable in multiple projects, so limiting this lookup to the
 * material's original project could miss a valid cross-project reference.
 */
async function readCanvasMaterialReferences(
  tx: Prisma.TransactionClient,
  workspaceOwnerId: string,
  includeHistory: boolean,
) {
  const canvases = await tx.canvas.findMany({
    where: { userId: workspaceOwnerId },
    select: {
      id: true,
      nodes: {
        select: {
          data: true,
          studioDocument: { select: { document: true } },
        },
      },
      ...(includeHistory ? { snapshots: {
        select: {
          id: true,
          document: true,
          studioDocuments: { select: { document: true } },
        },
      } } : {}),
    },
  })
  const templates = await tx.canvasWorkflowTemplate.findMany({
    where: { userId: workspaceOwnerId },
    select: {
      id: true,
      nodes: true,
      edges: true,
      studioDocuments: { select: { document: true } },
    },
  })
  return {
    canvases: includeHistory ? canvases : canvases.map(({ id, nodes }) => ({ id, nodes })),
    templates,
  }
}

/** Trash checks read active references once, never the non-blocking snapshots. */
export async function findCanvasMaterialsReferences(
  tx: Prisma.TransactionClient,
  workspaceOwnerId: string,
  materials: readonly DeletableCanvasMaterialIdentity[],
): Promise<Map<string, CanvasMaterialReferenceSummary>> {
  if (materials.length === 0) return new Map()
  const { canvases, templates } = await readCanvasMaterialReferences(tx, workspaceOwnerId, false)
  // A library filter can contain thousands of materials. Traverse each live
  // document once and count a material at most once per canvas or template.
  const byToken = new Map<string, Set<string>>()
  const results = new Map<string, CanvasMaterialReferenceSummary>()
  for (const material of materials) {
    results.set(material.id, { referenced: false, counts: { currentCanvases: 0, workflowTemplates: 0, historySnapshots: 0 } })
    for (const value of [material.id, material.resultUrl, material.storageKey]) {
      const token = value?.trim()
      if (!token) continue
      const matches = byToken.get(token) || new Set<string>()
      matches.add(material.id)
      byToken.set(token, matches)
    }
  }
  function countDocument(document: unknown, kind: 'currentCanvases' | 'workflowTemplates') {
    const found = new Set<string>()
    function visit(value: unknown) {
      if (typeof value === 'string') {
        for (const id of byToken.get(value) || []) found.add(id)
      } else if (value && typeof value === 'object') {
        for (const child of Object.values(value)) visit(child)
      }
    }
    visit(document)
    for (const id of found) {
      const result = results.get(id)!
      result.referenced = true
      result.counts[kind]++
    }
  }
  for (const canvas of canvases) countDocument(canvas.nodes, 'currentCanvases')
  for (const template of templates) countDocument([template.nodes, template.edges, template.studioDocuments], 'workflowTemplates')
  return results
}

export async function findCanvasMaterialReferences(
  tx: Prisma.TransactionClient,
  workspaceOwnerId: string,
  material: DeletableCanvasMaterialIdentity,
  { includeHistory = true }: { includeHistory?: boolean } = {},
): Promise<CanvasMaterialReferenceSummary> {
  const { canvases, templates } = await readCanvasMaterialReferences(tx, workspaceOwnerId, includeHistory)
  return summarizeCanvasMaterialReferences([material.id, material.resultUrl || '', material.storageKey || ''], canvases, templates)
}

export function canvasMaterialReferenceConflictMessage(counts: CanvasMaterialReferenceCounts): string {
  const currentReferences = [
    counts.currentCanvases > 0 ? `${counts.currentCanvases} 个当前画布` : '',
    counts.workflowTemplates > 0 ? `${counts.workflowTemplates} 个工作流模板` : '',
  ].filter(Boolean)
  return `无法删除：该素材仍被${currentReferences.join('、')}引用。请先移除这些当前引用，再重试。历史版本仍可查看，不阻止移入回收站。`
}
