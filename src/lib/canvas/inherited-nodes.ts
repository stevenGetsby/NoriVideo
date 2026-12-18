import type { Prisma } from '@prisma/client'
import { getSignedUrl } from '@/lib/storage'
import { inheritedPosition } from './inherited-position'

const media = {
  image: [300, 200, 'imageUrl'], video: [320, 220, 'videoUrl'],
  audio: [320, 150, 'audioUrl'], model3d: [320, 240, 'modelUrl'],
} as const

export function inheritedCanvasNodes(canvasId: string, copies: Prisma.FrameosMaterialCreateManyInput[]): Prisma.CanvasNodeCreateManyInput[] {
  const nodes: Prisma.CanvasNodeCreateManyInput[] = []
  for (const copy of copies) {
    if (!copy.id || !Object.hasOwn(media, copy.type)) continue
    const url = copy.storageKey ? getSignedUrl(copy.storageKey, 3600) : copy.resultUrl
    if (!url) continue
    const [maxWidth, maxHeight, field] = media[copy.type as keyof typeof media]
    const metadata = copy.metadata as { width?: number; height?: number } | null
    const w = Number(metadata?.width), h = Number(metadata?.height)
    const scale = w > 0 && h > 0 && Number.isFinite(w + h) ? Math.min(maxWidth / w, maxHeight / h) : 0
    const width = scale ? w * scale : maxWidth
    const height = scale ? h * scale : maxHeight
    const centre = inheritedPosition(nodes.length, copies.length)
    nodes.push({
      canvasId, type: copy.type === 'model3d' ? 'model_3d' : copy.type, status: 'SUCCEEDED',
      position: { x: centre.x - width / 2, y: centre.y - height / 2 }, size: { width, height },
      data: { title: copy.title || '继承资产', mediaType: copy.type, origin: copy.source === 'upload' ? 'upload' : 'project',
        contentUrl: url, [field]: url, materialId: copy.id, inheritedOnCreate: true, prompt: '' },
    })
  }
  return nodes
}
