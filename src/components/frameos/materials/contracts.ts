import { inheritedMaterialSource } from '@/lib/frameos/material-inherit'

export type MaterialType = 'image' | 'video' | 'audio' | 'model3d'

export interface FrameosMaterialItem {
  id: string
  projectId: string
  projectName: string
  creatorId?: string | null
  ownerName: string | null
  personalOwnerId?: string | null
  canEdit?: boolean
  canTrash?: boolean
  personal?: boolean
  title: string | null
  type: MaterialType
  businessSource?: 'canvas' | 'batch_workflow' | FrameosMaterialItem['source']
  source: 'toolbox' | 'creative' | 'production' | 'upload'
  status: 'ready' | 'processing' | 'failed'
  isFavorited: boolean
  resultUrl: string | null
  storageKey: string | null
  url: string | null
  canReturnToPersonal?: boolean
  metadata?: Record<string, unknown> | null
  voice?: { materialId: string; title: string | null; url: string | null } | null
  deletedAt?: string | null
  deletedById?: string | null
  createdAt: string
  updatedAt: string
}

export interface FrameosMaterialProjectOption {
  id: string
  name: string
  workId?: string | null
  workName?: string | null
}

export interface FrameosMaterialCreatorOption {
  id: string
  name: string
}

export interface FrameosMaterialLibraryCapabilities {
  trash: {
    supported: boolean
    count: number
    reason: string | null
  }
}

export const MATERIAL_SOURCE_LABELS: Record<NonNullable<FrameosMaterialItem['businessSource']>, string> = {
  canvas: '画布',
  batch_workflow: '视频工作流',
  toolbox: '工具箱',
  creative: '资产生成',
  production: '作品制作',
  upload: '本地上传',
}

export function materialSourceLabel(item: Pick<FrameosMaterialItem, 'source' | 'metadata' | 'businessSource'>): string {
  const inherited = inheritedMaterialSource(item.metadata)
  return inherited ? `继承自「${inherited.projectName}」` : MATERIAL_SOURCE_LABELS[item.businessSource || item.source]
}
