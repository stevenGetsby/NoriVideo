import { generationSource, workflowFilename } from './generation-source'
import { prisma } from '@/lib/prisma'
import { buildNovelVideoExportFileName } from '@/lib/novel-promotion/video-export-name'

export async function materialDownloadFileName(material: {
  id: string; projectId: string; title: string | null; ownerName: string | null; type: string; createdAt: Date; metadata: unknown
}, extension = material.type === 'image' ? 'png' : 'mp4') {
  const project = material.projectId === 'global' || material.projectId === 'global-asset-hub' ? null
    : await prisma.project.findUnique({ where: { id: material.projectId }, select: { name: true, work: { select: { name: true } } } })
  const settings = project ? await prisma.novelPromotionProject.findUnique({ where: { projectId: material.projectId }, select: { exportNamingTemplate: true } }) : null
  const sequence = await prisma.frameosMaterial.count({
    where: { projectId: material.projectId, type: material.type, OR: [{ createdAt: { lt: material.createdAt } }, { createdAt: material.createdAt, id: { lte: material.id } }] },
  })
  const metadata = material.metadata && typeof material.metadata === 'object' && !Array.isArray(material.metadata) ? material.metadata as Record<string, unknown> : {}
  let generationIndex = typeof metadata.generationIndex === 'number' ? metadata.generationIndex : null
  const asset = material.type === 'video' || material.type === 'image' ? await prisma.frameosToolboxAsset.findFirst({ where: { materialId: material.id }, select: { id: true, createdAt: true, params: true, source: true, projectId:true } }) : null
  if (asset && generationSource(asset) === 'batch_workflow') {
    const p = (asset.params || {}) as Record<string,unknown>
    const title = typeof p.itemTitle === 'string' ? p.itemTitle : typeof p.title === 'string' && material.type === 'video' ? p.title.split(' · 镜')[0] : '视频工作流'
    if (material.type === 'video') return workflowFilename(title,`第${String(Number(p.shotIndex) || 1).padStart(3,'0')}镜`,Number(p.takeIndex),'mp4')
    const category = ({character:'角色',scene:'场景',location:'场景',prop:'道具'} as Record<string,string>)[String(p.assetCategory)] || '图片'
    const version = Number(p.versionIndex) || (typeof p.workflowAssetId === 'string' && typeof p.batchItemId === 'string' ? await prisma.frameosToolboxAsset.count({ where: {
      projectId:asset.projectId, type:'image', AND:[{params:{path:'$.workflowAssetId',equals:p.workflowAssetId}},{params:{path:'$.batchItemId',equals:p.batchItemId}}],
      OR:[{createdAt:{lt:asset.createdAt}},{createdAt:asset.createdAt,id:{lte:asset.id}}],
    } }) : 1)
    return workflowFilename(title,`${category}_${material.title || material.id}`,version,extension)
  }
  if (asset && material.type === 'video' && generationIndex === null) {
    const params = asset.params && typeof asset.params === 'object' && !Array.isArray(asset.params) ? asset.params as Record<string, unknown> : {}
    const nodeId = typeof params.nodeId === 'string' ? params.nodeId : ''
    const title = typeof params.title === 'string' ? params.title : ''
    if (nodeId || title) generationIndex = await prisma.frameosToolboxAsset.count({
      where: { projectId: material.projectId, type: 'video',
        params: { path: nodeId ? '$.nodeId' : '$.title', equals: nodeId || title },
        OR: [{ createdAt: { lt: asset.createdAt } }, { createdAt: asset.createdAt, id: { lte: asset.id } }] },
    })
  }
  return buildNovelVideoExportFileName({
    projectName: project?.work.name || project?.name || '账号素材', sequence: Math.max(1, sequence),
    generationName: material.title, creatorName: material.ownerName || '未记录创建者',
    template: material.type === 'video' ? settings?.exportNamingTemplate : `{project}_{generation}_${material.type === 'image' ? '图片' : material.type === 'audio' ? '音频' : '模型'}{sequence}_{creator}`,
    generationIndex,
  })
}
