import type { ResolvedSequenceSegment } from './sequence'
import { isStoryNodeType } from './compile'

type Node = { id: string; type?: string; data: Record<string, unknown>; position: { x: number; y: number } }

/** An unconnected production board has no story path. Preview its clips without authoring one. */
export function boardClips(nodes: readonly Node[], projectId: string, chapterName: string): ResolvedSequenceSegment[] {
  if (nodes.some(node => isStoryNodeType(node.type))) return []
  return nodes.filter(node => node.type === 'video' || node.type === 'production_video')
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .flatMap(({ id, data }) => {
      const url = [data.videoUrl, data.contentUrl].find((v): v is string => typeof v === 'string' && !!v.trim())
      if (!url) return []
      const title = typeof data.title === 'string' && data.title.trim() || '视频'
      return [{
        segment: { id, projectId, title, sceneNodeId: id, branch: false, removed: false },
        chapterName, canvasId: null, scene: null, orphan: null,
        media: { kind: 'video' as const, url, posterUrl: typeof data.posterUrl === 'string' ? data.posterUrl : null },
      }]
    })
}
