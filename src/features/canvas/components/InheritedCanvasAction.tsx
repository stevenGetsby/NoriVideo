'use client'

import { useEffect, useState } from 'react'
import { fetchAllFrameosMaterials } from '@/components/frameos/materials/fetch-all-materials'
import type { FrameosMaterialItem } from '@/components/frameos/materials/contracts'
import { isInheritedMaterial } from '@/lib/frameos/material-inherit'

export function InheritedCanvasAction({ projectId, canvasId, onInsert }: {
  projectId: string
  canvasId: string
  onInsert: (items: FrameosMaterialItem[]) => void
}) {
  const [items, setItems] = useState<FrameosMaterialItem[]>([])
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ projectId, forCanvas: canvasId, onlyWork: projectId, scope: 'project', limit: '500' })
    setFailed(false)
    setItems([])
    void fetchAllFrameosMaterials(params, controller.signal).then(rows => {
      if (!controller.signal.aborted) setItems(rows.filter(row => row.projectId === projectId && !row.personal && row.status === 'ready' && !row.deletedAt && row.url && isInheritedMaterial(row)))
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [projectId, canvasId, attempt])
  if (!failed && !items.length) return null
  return <button className="nori-inherited-insert" type="button" onClick={() => failed ? retry(n => n + 1) : onInsert(items)}>
    {failed ? '重新读取继承资产' : `添加继承资产到画布（${items.length}）`}
  </button>
}
