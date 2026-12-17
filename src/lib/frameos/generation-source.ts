export function generationSource(asset: { source?: string; params?: unknown }) {
  const p = (asset.params || {}) as Record<string,unknown>
  const present = (value:unknown) => typeof value === 'string' && value.trim().length > 0
  if (asset.source === 'batch_workflow' || present(p.batchRunId) || present(p.batchItemId)) return 'batch_workflow'
  if (asset.source === 'canvas' || present(p.canvasId)) return 'canvas'
  return 'toolbox'
}

export function generationPrefix(source: ReturnType<typeof generationSource>, type:'image'|'video') {
  return `${source === 'batch_workflow' ? 'workflow' : source}-${type}`
}

export function workflowFilename(title:string, subject:string, version:number, ext:string) {
  const clean = (s:string) => Array.from(s.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'_').trim().replace(/^[. ]+|[. ]+$/g,'')).slice(0,28).join('')
  const index = Number.isSafeInteger(version) && version > 0 ? version : 1
  return `${clean(title) || '未命名作品'}_${clean(subject) || '素材'}_V${String(index).padStart(2,'0')}.${/^[a-z0-9]{2,5}$/i.test(ext) ? ext : 'bin'}`
}
