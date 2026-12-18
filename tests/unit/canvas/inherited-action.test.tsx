// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { InheritedCanvasAction } from '@/features/canvas/components/InheritedCanvasAction'
import { createMaterialFlowNode } from '@/features/canvas/material-node'
import { inheritedPosition } from '@/lib/canvas/inherited-position'

const fetchRows = vi.hoisted(() => vi.fn())
vi.mock('@/components/frameos/materials/fetch-all-materials', () => ({ fetchAllFrameosMaterials: fetchRows }))

it('places two inherited copies from the empty canvas only on click and ignores unrelated rows', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const row = { projectId: 'new', id: 'a', status: 'ready', type: 'image', url: '/a', metadata: { inheritedFrom: { projectId: 'old', materialId: 'original' } } }
  fetchRows.mockResolvedValue([row, { ...row, id: 'b', url: '/b' }, { ...row, projectId: 'old' }, { ...row, personal: true }, { ...row, metadata: {} }])
  const host = document.createElement('div')
  const root = createRoot(host)
  const insert = vi.fn()
  try {
    await act(async () => root.render(<InheritedCanvasAction projectId="new" canvasId="canvas" onInsert={insert} />))
    expect(host.textContent).toContain('添加继承资产到画布（2）')
    expect(insert).not.toHaveBeenCalled()
    host.querySelector('button')!.click()
    const items = insert.mock.calls[0][0] as Parameters<typeof createMaterialFlowNode>[0][]
    const nodes = items.map((item, i) => createMaterialFlowNode(item, inheritedPosition(i, items.length))!)
    expect(nodes.map(node => node.data.materialId)).toEqual(['a', 'b'])
    expect(nodes[0].position.x + nodes[0].width!).toBeLessThan(nodes[1].position.x)
  } finally {
    await act(async () => root.unmount())
  }
})
