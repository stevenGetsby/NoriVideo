import type { BatchItemDTO, WorkflowAssetItem } from './types'

// Use explicit view labels, not camera directions in a scene's prose.
export function isReverseLocation(asset: Pick<WorkflowAssetItem, 'kind' | 'name' | 'roleOrUsage'> & { id?: string }) {
  if (asset.kind !== 'location') return false
  const label = /反打|反向机位|反向视角|reverse[ _-]?(angle|shot|view)/i
  return Boolean(asset.id?.startsWith('loc_rev_')) || label.test(asset.name) ||
    /^(?:场景)?(?:反打|反向机位|反向视角|reverse[ _-]?(angle|shot|view))/i.test(asset.roleOrUsage?.trim() || '')
}

export function needsBatchImage(asset: WorkflowAssetItem) {
  return !isReverseLocation(asset) && (asset.status === 'pending' || asset.status === 'failed')
}

function emptyImageSlot(slot: Record<string, unknown>): boolean {
  if (slot.status !== 'pending' && slot.status !== 'failed') return false
  if (slot.awaitingSourceAsset || slot.requestedByActorId || (slot.taskId && slot.status !== 'failed')) return false
  // Also fail closed on legacy view collections or queued uploads outside the current DTO.
  return !Object.entries(slot).some(([key, value]) =>
    /^(?:imageUrl|storageKey|materialId|toolboxAssetId|referenceImageUrl|images|views|otherViews|viewImages|referenceImages|uploading|uploadStatus|uploadTaskId|pendingUpload|imageVersions|imageUrls|imageId|referenceImageId|referenceMaterialId|thumbnailUrl|alternateViews)$/i.test(key)
    && (Array.isArray(value) ? value.length > 0 : Boolean(value)))
}

/** Shared preview and server recheck. Never unlink a parent or a shot reference. */
export function removableImageLessIds(item: BatchItemDTO): string[] {
  const assets = item.stageOutputs.asset_extraction?.items || []
  const protectedIds = new Set(assets.map(a => a.sourceAssetId).filter(Boolean))
  const names = new Set<string>()
  const ids = new Set<string>()
  for (const a of assets) {
    if (!a.id || ids.has(a.id)) return []
    ids.add(a.id)
  }
  for (const shot of item.stageOutputs.storyboard?.shots || []) {
    for (const id of shot.referencedAssetIds || []) protectedIds.add(id)
    for (const name of shot.referencedAssetNames || []) names.add(name)
  }
  for (const shot of item.stageOutputs.video_gen?.shots || []) {
    for (const id of shot.referencedAssetIds || []) protectedIds.add(id)
  }
  return assets.filter(a => !protectedIds.has(a.id) && !a.sourceAssetId && !a.voiceMaterialId && !a.voiceMaterialUrl
    && ![a.name, ...(a.aliases || [])].some(name => names.has(name))
    && emptyImageSlot({ ...a }) && Array.isArray(a.versions)
    && a.versions.every(v => v && v.source === 'generated' && v.status === 'failed' && emptyImageSlot({ ...v })))
    .map(a => a.id)
}
