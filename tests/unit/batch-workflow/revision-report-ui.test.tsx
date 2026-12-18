// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { RevisionReport } from '@/components/batch-workflow/RevisionReport'
import type { RevisionResult } from '@/lib/batch-workflow/rewrite-revision'

it('selects whole linked groups, blocks unverified changes and keeps historical results read-only',async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true})
  const host=document.createElement('div')
  const root=createRoot(host)
  const onApply=vi.fn()
  const proposals=[1,2,5].map(scene=>({scene,field:'visualAction' as const,before:'Open the gate',after:'Close the gate',reason:'Continuity'}))
  const result:RevisionResult={input:'x',review:'a',createdAt:'b',rules:['Map'],raw:['raw proposal','raw review'],modelKey:'mock',calls:2,edits:proposals.slice(0,2),proposals,issues:[],
    groups:[{ready:true,keys:['1/visualAction','2/visualAction']},{ready:false,keys:['5/visualAction']}],
    verification:[{rule:'Map',scene:5,origin:'总纲',warning:'摘录位置与标注不一致',result:'issue',quote:'The harbor',finding:'Not on the map'}]}
  try {
    await act(async()=>root.render(<RevisionReport result={result} onApply={onApply}/>))
    const [first,blocked]=host.querySelectorAll('input')
    const write=host.querySelectorAll('button')[1]
    expect(write.disabled).toBe(true)
    expect(blocked.disabled).toBe(true)
    expect(host.textContent).toContain('总纲')
    expect(host.textContent).toContain('摘录位置与标注不一致')
    await act(async()=>first.click())
    expect(write.textContent).toContain('（2）')
    await act(async()=>write.click())
    expect(onApply).toHaveBeenCalledWith(proposals.slice(0,2))
    await act(async()=>root.render(<RevisionReport result={result}/>))
    expect(host.querySelector('input,button')).toBeNull()
    expect(host.textContent).toContain('raw review')
  } finally {await act(async()=>root.unmount())}
})
