// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { confirmAction } from '@/lib/ui/feedback'
vi.mock('@/lib/ui/feedback',()=>({confirmAction:vi.fn()}))
import { PackageStageControl } from '@/components/batch-workflow/PackageStageControl'
import type { BatchItemDTO, WorkflowSkillDTO } from '@/lib/batch-workflow/types'

it('keeps the success report visible and requires confirmation before resuming a failed single-file skill', async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const skill={id:'mini',name:'Asset tags',stage:'asset_extraction',packageOrigin:'stored',version:1,persistedPackage:true,skillPackage:{files:{'SKILL.md':'Extract tags.'}}} as unknown as WorkflowSkillDTO
  const previous={skillId:'mini',version:1,preloaded:['SKILL.md'],events:[],turns:[{action:'a',text:'old'}],issues:[],requests:1}
  const failure={...previous,failure:'bad data',instruction:'red only',requests:3,turns:[{action:'a',text:'failed raw'}]}
  const item={stageStates:{asset_extraction:{status:'waiting_review'}},stageOutputs:{packageReports:{asset_extraction:previous},packageFailures:{asset_extraction:failure}}} as unknown as BatchItemDTO
  const onRun=vi.fn(async()=>{}),host=document.createElement('div'),root=createRoot(host)
  try {
    await act(async()=>root.render(<PackageStageControl item={item} manual skill={skill} onRun={onRun}/>))
    await act(async()=>host.querySelector('button')!.click())
    const dialog=document.querySelector('[aria-label="安装包执行"]')!
    expect(dialog.textContent).toContain('已保留待审成果')
    expect(dialog.textContent).toContain('最多再请求 13 次')
    const resume=Array.from(dialog.querySelectorAll('button')).find(b=>b.textContent?.includes('从失败处继续'))!
    vi.mocked(confirmAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await act(async()=>resume.click());expect(onRun).not.toHaveBeenCalled()
    await act(async()=>resume.click());expect(onRun).toHaveBeenCalledWith({packageAgentV2:expect.objectContaining({resume:true,instruction:'red only',paths:['SKILL.md'],limit:16})})
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals()}
})

it('keeps paid storyboard planning and independent review separate and cancellable',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const skill={id:'mini',stage:'storyboard',packageOrigin:'stored',version:1,persistedPackage:true,skillPackage:{files:{'SKILL.md':'Direct scenes.'}}} as unknown as WorkflowSkillDTO
  const item={stageStates:{storyboard:{status:'waiting_review'}},stageOutputs:{storyboard:{shots:[{shotIndex:1,videoPrompt:'窗边站着女孩。'}]},packageReports:{storyboard:{skillId:'mini',version:1,issues:[],preloaded:['SKILL.md'],turns:[],events:[],requests:1}}}} as unknown as BatchItemDTO
  const onRun=vi.fn(async()=>{}),host=document.createElement('div'),root=createRoot(host)
  try {
    await act(async()=>root.render(<PackageStageControl item={item} manual skill={skill} onRun={onRun}/>))
    await act(async()=>host.querySelector('button')!.click())
    const dialog=document.querySelector('[aria-label="安装包执行"]')!
    const button=(label:string)=>Array.from(dialog.querySelectorAll('button')).find(b=>b.textContent?.includes(label))!
    vi.mocked(confirmAction).mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await act(async()=>button('独立复核整稿').click())
    await act(async()=>Array.from(dialog.querySelectorAll('label')).find(l=>l.textContent?.includes('下次生成前规划全剧'))!.querySelector('input')!.click())
    await act(async()=>button('预规划并逐段生成').click());expect(onRun).not.toHaveBeenCalled()
    await act(async()=>button('独立复核整稿').click());expect(onRun).toHaveBeenCalledWith({packageAgentV2:{id:'mini',version:1,paths:[],limit:1,instruction:'',boardCheck:{key:expect.any(String)}}})
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals()}
})

it('selects old costumes and excludes a prop only for this generation', async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const skill={id:'mini',stage:'storyboard',packageOrigin:'stored',version:1,persistedPackage:true,skillPackage:{files:{'SKILL.md':'## Workflow\n1. Check locations'}}} as unknown as WorkflowSkillDTO
  const item={stageStates:{storyboard:{status:'pending'}},stageOutputs:{script_rewrite:{characters:[{name:'Alice'}]},asset_extraction:{items:[{id:'coat',kind:'character',name:'Old costume'},{id:'book',kind:'prop',name:'Book'}]}}} as unknown as BatchItemDTO
  const onRun=vi.fn(async()=>{}),host=document.createElement('div'),root=createRoot(host)
  try {
    await act(async()=>root.render(<PackageStageControl item={item} manual skill={skill} onRun={onRun}/>))
    await act(async()=>host.querySelector('button')!.click())
    const dialog=document.querySelector('[aria-label="安装包执行"]')!
    const role=dialog.querySelector('select')!
    await act(async()=>{role.value='Alice';role.dispatchEvent(new Event('change',{bubbles:true}))})
    for(const label of ['Book','Check locations']) await act(async()=>Array.from(dialog.querySelectorAll('label')).find(l=>l.textContent?.includes(label))!.querySelector('input')!.click())
    const run=Array.from(dialog.querySelectorAll('button')).find(b=>b.textContent?.includes('准备 1 步并生成'))!
    vi.mocked(confirmAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await act(async()=>run.click());expect(onRun).not.toHaveBeenCalled()
    await act(async()=>run.click());expect(onRun).toHaveBeenCalledWith({packageAgentV2:expect.objectContaining({steps:['Check locations'],reuse:{roles:{coat:'Alice'},excluded:['book']}})})
    expect(item.stageOutputs.asset_extraction?.items).toHaveLength(2)
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals()}
})

it('hides synthetic package controls and only runs a stored package after an explicit in-stage action', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const item = { stageStates: { storyboard: { status: 'pending' } }, stageOutputs: {} } as BatchItemDTO
  const skill = {
    id: 'mine',
    version: 1,
    name: '导演',
    stage: 'storyboard',
    skillPackage: {
      instructions: '必读 references/a.md',
      files: { 'SKILL.md': '主指令', 'references/a.md': '正文' },
    },
  } as unknown as WorkflowSkillDTO
  const onRun = vi.fn(async () => {})
  const host = document.createElement('div')
  document.body.appendChild(host)
  const stage = createRoot(host)
  try {
    await act(async () =>
      stage.render(<PackageStageControl skill={skill} item={item} manual onRun={onRun} />),
    )
    expect(host.textContent).toBe('')
    await act(async () =>
      stage.render(
        <PackageStageControl skill={{ ...skill, persistedPackage: true }} item={item} manual onRun={onRun} />,
      ),
    )
    await act(async () => host.querySelector('button')!.click())
    expect(onRun).not.toHaveBeenCalled()
    const dialog = document.querySelector('[aria-label="安装包执行"]')!
    expect(dialog.textContent).toContain('随主指令预载 1 份资料')
    await act(async () => dialog.querySelector<HTMLButtonElement>('.wf-btn-primary')!.click())
    expect(onRun).toHaveBeenCalledWith({
      packageAgentV2: expect.objectContaining({ id: 'mine', version: 1, paths: ['references/a.md'] }),
    })
  } finally {
    await act(async () => stage.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
