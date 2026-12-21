import type { FrameosMaterial, Prisma } from '@prisma/client'
import type { AuthSession } from '@/lib/api-auth'
import { ApiError } from '@/lib/api-errors'
import { assetJson, assetMeta, syncLooks } from '@/lib/frameos/asset-looks'
import { characterVoiceMaterialId, withCharacterVoiceMaterial } from '@/lib/frameos/character-voice-reference'
import { requireMaterialProjectAccess, ACCOUNT_MATERIAL_PROJECT_IDS } from '@/lib/frameos/material-access'
import { getWorkspaceActor } from '@/lib/collaboration/access'
import { PERSONAL_MATERIAL_PROJECT_ID } from '@/lib/frameos/material-ownership'
import { supersededByMaterialId } from '@/lib/frameos/material-supersede'
import { frameosAssetCategoryFromMetadata } from '@/lib/frameos/material-category'
import type { WorkflowAssetItem } from './types'

export interface VoiceLibraryPlan {
  token: string
  title: string
  create: boolean
  classify: boolean
  inherited: boolean
  personal: boolean
  replace: boolean
}
export interface VoiceLibraryConsent { token: string; replace: boolean }
interface Context {
  session: AuthSession
  userId: string
  projectId: string
  runId: string
  itemId: string
  revision: number
  asset: WorkflowAssetItem
  voiceId: string
}
const conflict = () => new ApiError('CONFLICT', { message: '角色或音色已变更，请重新选择角色并确认。' })
const unavailable = () => new ApiError('INVALID_PARAMS', { message: '请在 S3 选择本作品或本人个人库中已就绪的角色图，也可以取消同步，仅绑定当前条目。' })

// Both preview and commit resolve the selected image from the saved workflow, never from a client URL.
export async function resolveVoiceLibraryPlan(tx: Prisma.TransactionClient, ctx: Context) {
  const { asset, userId, projectId, voiceId } = ctx
  if (asset.kind !== 'character' || projectId === PERSONAL_MATERIAL_PROJECT_ID || ACCOUNT_MATERIAL_PROJECT_IDS.has(projectId)) throw unavailable()
  await requireMaterialProjectAccess(tx, ctx.session, projectId)
  const scope = { userId, projectId, personalOwnerId: null, deletedAt: null, status: 'ready' }
  const voice = await tx.frameosMaterial.findFirst({ where: { ...scope, id: voiceId, type: 'audio' } })
  const origin = assetMeta(voice?.metadata)
  if (!voice || (!voice.storageKey && !voice.resultUrl) || origin.originType !== 'workflow-voice-clip' || origin.sourceRunId !== ctx.runId || origin.sourceItemId !== ctx.itemId) throw conflict()
  const version = asset.versions[asset.selectedVersionIndex]
  if (!['ready', 'reused'].includes(version?.status ?? asset.status)) throw unavailable()
  const imageId = version ? version.materialId : asset.materialId
  let image: FrameosMaterial | null
  let storageKey: string | null = null
  let imageScope: typeof scope | (Omit<typeof scope, 'personalOwnerId'> & { personalOwnerId: string }) = scope
  if (imageId) {
    image = await tx.frameosMaterial.findFirst({ where: { ...scope, type: 'image', id: imageId } })
    if (!image) {
      const actor = getWorkspaceActor(ctx.session)
      if (!actor.actorId || actor.workspaceOwnerId !== userId || actor.assetLibraryRestricted) throw unavailable()
      imageScope = { ...scope, projectId: PERSONAL_MATERIAL_PROJECT_ID, personalOwnerId: actor.actorId }
      image = await tx.frameosMaterial.findFirst({ where: { ...imageScope, type: 'image', id: imageId } })
      if (!image) throw new ApiError('INVALID_PARAMS', { message: '无法同步这张角色图。请选择本作品或本人个人库中的角色，或关闭同步，仅绑定当前条目。' })
    }
    if (!image.storageKey && !image.resultUrl) throw unavailable()
  } else {
    const toolboxId = version ? version.toolboxAssetId : asset.toolboxAssetId
    if (!toolboxId) throw unavailable()
    const saved = await tx.frameosToolboxAsset.findFirst({ where: { id: toolboxId, userId, projectId, type: 'image', status: 'ready' } })
    const params = assetMeta(saved?.params)
    if (params.batchRunId !== ctx.runId || params.batchItemId !== ctx.itemId || params.workflowAssetId !== asset.id || params.assetCategory !== 'character') throw unavailable()
    storageKey = saved?.resultUrl || null
    if (!storageKey || storageKey !== (version?.storageKey || version?.imageUrl || asset.storageKey || asset.imageUrl) || /^(?:[a-z]+:|\/)/i.test(storageKey)) throw unavailable()
    const existing = await tx.frameosMaterial.findMany({ where: { userId, type: 'image', storageKey }, take: 2 })
    image = existing.length ? existing[0] : null
    if (existing.length > 1 || (saved?.materialId && image?.id !== saved.materialId) || (image && (image.deletedAt || image.personalOwnerId || image.projectId !== projectId || image.status !== 'ready'))) throw unavailable()
  }
  const meta = assetMeta(image?.metadata)
  const inherited = Boolean(meta.lookOf && meta.lookVoice === 'inherit')
  if (supersededByMaterialId(image?.metadata)) throw unavailable()
  let target: FrameosMaterial | null = image
  if (inherited) {
    if (typeof meta.lookOf !== 'string') throw unavailable()
    target = await tx.frameosMaterial.findFirst({ where: { ...imageScope, type: 'image', id: meta.lookOf } })
    if (!target || assetMeta(target.metadata).lookOf || supersededByMaterialId(target.metadata)) throw unavailable()
  }
  const category = frameosAssetCategoryFromMetadata(target?.metadata)
  if (category !== 'character' && category !== 'other') throw unavailable()
  const previous = characterVoiceMaterialId(target?.metadata)
  const personal = imageScope.projectId === PERSONAL_MATERIAL_PROJECT_ID
  // A personal image must reference audio in the same personal library. Keep S3 on the project clip.
  if (personal && !voice.storageKey) throw unavailable()
  const copy = personal ? await tx.frameosMaterial.findFirst({
    where: { ...imageScope, type: 'audio', storageKey: voice.storageKey },
  }) : null
  const plan: VoiceLibraryPlan = {
    personal,
    token: JSON.stringify([imageScope.projectId, copy?.id, copy?.updatedAt, ctx.revision, asset.id, voice.id, image?.id, image?.updatedAt, target?.id, target?.updatedAt, previous, version?.toolboxAssetId || asset.toolboxAssetId]),
    title: target?.title || asset.name, create: !target, classify: !!target && category === 'other', inherited,
    replace: !!previous && previous !== (personal ? copy?.id : voice.id),
  }
  return { plan, target, image, voice, storageKey, scope, imageScope, copy }
}

export async function syncWorkflowVoice(tx: Prisma.TransactionClient, ctx: Context, consent: VoiceLibraryConsent): Promise<WorkflowAssetItem> {
  const { plan, target, image, voice, storageKey, scope, imageScope, copy } = await resolveVoiceLibraryPlan(tx, ctx)
  if (plan.token !== consent.token || (plan.replace && !consent.replace)) throw conflict()
  const locked = await tx.frameosMaterial.updateMany({
    where: { ...scope, id: voice.id, type: 'audio', updatedAt: voice.updatedAt },
    data: { updatedAt: new Date(Math.max(Date.now(), voice.updatedAt.getTime() + 1)) },
  })
  if (locked.count !== 1) throw conflict()
  let materialId = image?.id
  if (target) {
    let libraryVoiceId = voice.id
    if (copy) {
      const held = await tx.frameosMaterial.updateMany({
        where: { ...imageScope, id: copy.id, type: 'audio', updatedAt: copy.updatedAt },
        data: { updatedAt: new Date(Math.max(Date.now(), copy.updatedAt.getTime() + 1)) },
      })
      if (held.count !== 1) throw conflict()
      libraryVoiceId = copy.id
    } else if (plan.personal) {
      const saved = await tx.frameosMaterial.create({ data: {
        ...imageScope, type: 'audio', source: 'creative', title: voice.title, storageKey: voice.storageKey,
        resultUrl: voice.resultUrl, metadata: { originType: 'personal-voice-reference', assetCategory: 'voice' },
      } })
      libraryVoiceId = saved.id
    }
    const metadata = withCharacterVoiceMaterial({ ...assetMeta(target.metadata), assetCategory: 'character' }, libraryVoiceId)
    const result = await tx.frameosMaterial.updateMany({
      where: { ...imageScope, id: target.id, type: 'image', updatedAt: target.updatedAt }, data: { metadata: assetJson(metadata) },
    })
    if (result.count !== 1) throw conflict()
    if (!metadata.lookOf) {
      const changed = await syncLooks(tx, target, libraryVoiceId)
      if (plan.inherited && !changed.some((look) => look.id === image?.id)) throw conflict()
    }
  } else {
    if (!storageKey) throw unavailable()
    const created = await tx.frameosMaterial.create({ data: {
      ...scope, title: plan.title, type: 'image', source: 'creative', storageKey,
      metadata: { assetCategory: 'character', originType: 'workflow-character', voiceMaterialId: voice.id },
    } })
    materialId = created.id
  }
  if (!materialId) throw conflict()
  await tx.opsAuditLog.create({ data: {
    operatorUserId: getWorkspaceActor(ctx.session).actorId, scope: 'materials', action: 'material.workflowVoice',
    targetType: 'material', targetId: target?.id ?? materialId, afterJson: { projectId: imageScope.projectId, replaced: plan.replace },
  } })
  const asset = ctx.asset
  return { ...asset, materialId, versions: asset.versions.map((v, index) => index === asset.selectedVersionIndex ? { ...v, materialId } : v),
    voiceMaterialId: voice.id, voiceMaterialTitle: voice.title || '角色绑定音色', voiceMaterialUrl: voice.resultUrl || voice.storageKey }
}
