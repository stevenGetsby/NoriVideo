import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth } from '@/lib/api-auth'
import { projectReadWhere, workspaceUserWhere, getWorkspaceActor } from '@/lib/collaboration/access'
import { canActorAccessMaterial, PERSONAL_MATERIAL_PROJECT_ID } from '@/lib/frameos/material-ownership'
import { prisma } from '@/lib/prisma'
import { getObjectBuffer, getSignedObjectUrl, toFetchableUrl, extractStorageKey } from '@/lib/storage'
import { materialCreators, creatorDisplay } from '@/lib/frameos/material-creator'
import { materialDownloadFileName } from '@/lib/frameos/material-download'

export const GET = apiHandler(async (request: NextRequest, context: { params: Promise<{ materialId: string }> }) => {
  const auth = await requireUserAuth()
  if (isErrorResponse(auth)) return auth
  const { materialId } = await context.params
  const actor = getWorkspaceActor(auth.session)
  const users = await prisma.user.findMany({ where: workspaceUserWhere(actor.workspaceOwnerId), select: { id: true, name: true } })
  const material = await prisma.frameosMaterial.findFirst({ where: { id: materialId, userId: { in: users.map((user) => user.id) }, status: 'ready', deletedAt: null } })
  if (!material) throw new ApiError('NOT_FOUND')
  const personalAccessDenied = !canActorAccessMaterial(auth.session, material)
  if (personalAccessDenied) {
    // A generated project output (image/video/audio/3d) can also be filed in its creator's personal library.
    // Never trust an editable node's materialId alone as evidence of a shared output.
    const supportedToolboxTypes = new Set(['video', 'image', 'audio', 'model3d'])
    if (material.projectId !== PERSONAL_MATERIAL_PROJECT_ID
      || !supportedToolboxTypes.has(material.type)
      || material.source !== 'toolbox'
      || !material.storageKey) {
      throw new ApiError('NOT_FOUND')
    }
    const params = request.nextUrl.searchParams
    const rawProjectId = params.get('projectId')
    const projectId = rawProjectId && rawProjectId !== PERSONAL_MATERIAL_PROJECT_ID ? rawProjectId : null
    const canvasId = params.get('canvasId')
    const nodeId = params.get('nodeId')
    const matchesMaterialKey = (resultUrl: string | null | undefined) => {
      if (!resultUrl) return false
      return resultUrl === material.storageKey || extractStorageKey(resultUrl) === material.storageKey
    }
    if (projectId && canvasId && nodeId) {
      const project = await prisma.project.findFirst({ where: projectReadWhere(auth.session, projectId), select: { id: true } })
      if (!project || project.id !== projectId) throw new ApiError('NOT_FOUND')
      const canvasNodeType = material.type === 'model3d' ? 'model_3d' : material.type
      const node = await prisma.canvasNode.findFirst({
        where: { id: nodeId, canvasId, canvas: { projectId }, type: canvasNodeType, data: { path: '$.materialId', equals: material.id } },
        select: { id: true },
      })
      if (!node) throw new ApiError('NOT_FOUND')
      const output = await prisma.frameosToolboxAsset.findFirst({
        where: {
          projectId,
          userId: material.userId,
          type: material.type,
          materialId: material.id,
          status: 'ready',
          AND: [
            { params: { path: '$.canvasId', equals: canvasId } },
            { params: { path: '$.nodeId', equals: nodeId } },
          ],
        },
        select: { resultUrl: true },
      })
      if (!matchesMaterialKey(output?.resultUrl)) throw new ApiError('NOT_FOUND')
    } else {
      // Toolbox/material-library downloads do not carry canvasId/nodeId; prove ownership
      // through the ready toolbox output row and verify the caller can read its project.
      const output = await prisma.frameosToolboxAsset.findFirst({
        where: {
          ...(projectId ? { projectId } : {}),
          userId: material.userId,
          type: material.type,
          materialId: material.id,
          status: 'ready',
        },
        select: { projectId: true, resultUrl: true },
      })
      if (!output?.projectId || !matchesMaterialKey(output.resultUrl)) throw new ApiError('NOT_FOUND')
      const project = await prisma.project.findFirst({ where: projectReadWhere(auth.session, output.projectId), select: { id: true } })
      if (!project || project.id !== output.projectId) throw new ApiError('NOT_FOUND')
    }
  }
  if (material.projectId !== PERSONAL_MATERIAL_PROJECT_ID && !['global', 'global-asset-hub'].includes(material.projectId)) {
    const project = await prisma.project.findFirst({ where: projectReadWhere(auth.session, material.projectId), select: { id: true } })
    if (!project) throw new ApiError('NOT_FOUND')
  }
  const key = material.storageKey || extractStorageKey(material.resultUrl)
  if (!key) throw new ApiError('INVALID_PARAMS', { message: '该旧素材没有可下载的存储对象，请重新保存素材。' })
  const ext = key.split('.').at(-1)?.toLowerCase()
  const extensions: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', mkv: 'video/x-matroska', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', glb: 'model/gltf-binary' }
  if (!ext || !extensions[ext]) throw new ApiError('INVALID_PARAMS', { message: '该文件格式暂不支持下载。' })
  if (!personalAccessDenied) {
    const creators = await materialCreators(users.map(user => user.id), { page: [material.id] })
    material.ownerName = creatorDisplay(material, creators, new Map(users.map(user => [user.id, user.name]))).ownerName
  }
  const fallbackTypeLabel = material.type === 'video' ? '画布视频' : material.type === 'image' ? '画布图片' : material.type === 'audio' ? '画布音频' : material.type === 'model3d' ? '画布3D' : '画布素材'
  const name = personalAccessDenied ? `${fallbackTypeLabel}-${material.id}.${ext}` : (await materialDownloadFileName(material, ext)).replace(/\.mp4$/, `.${ext}`)
  const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(name)}`

  // Direct-connect mode: hand the client a signed object-storage URL so the
  // bytes skip the web process. Falls back to the streaming proxy below until
  // the bucket has CORS configured.
  if (request.nextUrl.searchParams.get('mode') === 'url') {
    const url = await getSignedObjectUrl(key, 600, { responseContentDisposition: disposition })
    return NextResponse.json({ url, filename: name })
  }

  const signedUrl = await getSignedObjectUrl(key, 600)
  if (!/^https?:\/\//i.test(signedUrl)) {
    const buffer = await getObjectBuffer(key)
    const headers = new Headers({
      'Content-Type': extensions[ext],
      'Content-Disposition': disposition,
      'X-Nori-Filename': encodeURIComponent(name),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Length': String(buffer.byteLength),
    })
    return new NextResponse(new Uint8Array(buffer), { status: 200, headers })
  }

  const upstream = await fetch(toFetchableUrl(signedUrl))
  if (!upstream.ok || !upstream.body) {
    throw new ApiError('EXTERNAL_ERROR', { message: `读取素材文件失败：HTTP ${upstream.status}` })
  }
  const headers = new Headers({
    'Content-Type': extensions[ext],
    'Content-Disposition': disposition,
    'X-Nori-Filename': encodeURIComponent(name),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  })
  const length = upstream.headers.get('content-length')
  if (length) headers.set('Content-Length', length)
  return new NextResponse(upstream.body, { status: 200, headers })
})
