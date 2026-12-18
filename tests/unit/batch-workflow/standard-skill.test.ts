import { afterEach, expect, it, vi } from 'vitest'
import { inspectRequiredReferences, stageEngine } from '@/lib/batch-workflow/stage-engine'
import { preparePackageSession, runPackageRequest } from '@/lib/batch-workflow/package-agent'
import { parseSkillPackageFileEntries } from '@/lib/batch-workflow/skill-package-archive'
import { continuityWarnings } from '@/lib/batch-workflow/rewrite-continuity'
import { parseSkillMarkdown } from '@/lib/batch-workflow/skill-package'
import type { WorkflowSkillDTO, WorkflowStage } from '@/lib/batch-workflow/types'

const main = `---
name: render-cards
description: >-
  Render visual cards
  from notes.
metadata:
  name: internal
  stage: video_gen
---
Compose an illustration.`
const option = { id:'example', version:1, limit:8, paths:[], instruction:'' }
function demo(stage: WorkflowStage = 'storyboard', files:Record<string,string> = {'SKILL.md':main}) {
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_ACTOR','a')
  vi.stubEnv('WORKFLOW_PACKAGE_AGENT_IDS','example')
  return {id:'example', stage, version:1, packageOrigin:'stored',persistedPackage:true, skillPackage:{files}} as WorkflowSkillDTO
}
afterEach(()=>vi.unstubAllEnvs())
it('keeps nested metadata out of platform fields and reads folded descriptions',()=>{
  expect(parseSkillMarkdown(main,{stage:'storyboard',slug:'s',name:'n'}).frontmatter).toMatchObject({name:'render-cards',description:'Render visual cards from notes.',stage:'storyboard'})
})
it('imports a standard folder without requiring a platform manifest or rewriting nested YAML',()=>{
  const entries=[{relativePath:'renderer/SKILL.md',content:main}]
  const parsed=parseSkillPackageFileEntries(entries,{stage:'storyboard',requireStage:true})
  expect(parsed.rawFrontmatterStage).toBeNull()
  expect(parsed.skillPackage.files['SKILL.md']).toBe(main)
  const renamed=parseSkillPackageFileEntries(entries,{stage:'storyboard',name:'New renderer'})
  expect(renamed.skillPackage.files['SKILL.md']).toContain('metadata:\n  name: internal\n  stage: video_gen')
  expect(renamed.skillPackage.frontmatter).toMatchObject({name:'New renderer',stage:'storyboard'})
})
it('derives hints from arbitrary project maps, keeping unrenamed cast untouched',()=>{
  const scenes=[{sceneIndex:1,dialogue:'夏澄：青青，等我！',visualAction:'夏澄把蓝图筒提在手里。'},
    {sceneIndex:2,dialogue:'林月：好。',visualAction:'林月抱紧蓝图筒。'}] as any
  const hints=continuityWarnings(scenes,'青青，等我！',{characterRenameMap:{郑青:'林月'}})
  expect(hints.some(h=>h.message.includes('青青'))).toBe(true)
  expect(hints.some(h=>h.message.includes('蓝图筒'))).toBe(true)
  expect(continuityWarnings(scenes,'青青，等我！',{characterRenameMap:{郑青:'郑青'}}).some(h=>h.message.includes('青青'))).toBe(false)
})
it('escapes embedded control characters without changing values and refuses truncated results', async()=>{
  const s=preparePackageSession(demo(),'storyboard',option,'a')!
  const text='{"caption":"line 1\nline 2\tindent"}'
  const r=await runPackageRequest(s,'report','a',async()=>({modelKey:'m',text}))
  expect(r.json.caption).toBe('line 1\nline 2\tindent')
  await expect(runPackageRequest(s,'report','b',async()=>({modelKey:'m',text,truncated:true}))).rejects.toThrow(/截断/)
})
it.each(['storyboard','asset_extraction','script_rewrite'] as const)('accepts a one-file persisted skill for %s without named audit steps', stage=>{
  const skill=demo(stage)
  expect(stageEngine(skill,stage,'skill_package',true)).toBe('package_agent')
  expect(preparePackageSession(skill,stage,option,'a')!.audit.preloaded).toEqual(['SKILL.md'])
  expect(()=>preparePackageSession({...skill,packageOrigin:'generated'},stage,option,'a')).toThrow()
})
it('resolves linked local text, nested requirements, cycles, missing paths and optional boundaries',()=>{
  const instructions=`## Required reading
- [style](./assets/layout%20guide.md#body)
- \`notes/第一章.txt\`
## Optional
- references/unused.txt
must read https://example.com/references/remote.md and ../references/escape.md
must read scripts/run.py
必读 [缺失](assets/absent.csv)`
  const files = {'SKILL.md':instructions,'assets/layout guide.md':'Must read [rules](more/rules.md)','assets/more/rules.md':'必读 `notes/第一章.txt`','notes/第一章.txt':'Required reading: `assets/layout guide.md`', 'references/unused.txt':'skip','scripts/run.py':'skip'}
  const p=inspectRequiredReferences(instructions,files,'asset_extraction')
  expect(p.required).toEqual(['assets/layout guide.md','notes/第一章.txt','assets/more/rules.md'])
  expect(p.missing).toEqual(['assets/absent.csv'])
})
it('repairs only a local syntax defect, retains the original, and replays without new usage', async()=>{
  const skill=demo('asset_extraction',{'SKILL.md':main,'notes/a.md':'data'})
  const s=preparePackageSession(skill,skill.stage,option,'a')!
  const text='{"items":[{\n "name":"图册\n}]}';const invoke=vi.fn(async()=>({text,modelKey:'m'}))
  expect((await runPackageRequest(s,'extract','A',invoke,'m')).json).toEqual({items:[{name:'图册'}]})
  expect(s.audit.turns[0].text).toBe(text)
  expect(s.audit.events.join(' ')).toContain('第 2 行')
  const next=preparePackageSession(skill,skill.stage,{...option,resume:true},'a',s.audit)!
  const result=await runPackageRequest(next,'extract','A',invoke,'m')
  expect(result.usage.calls).toBe(0);expect(invoke).toHaveBeenCalledOnce()
  expect(next.audit.requests).toBe(1)
  const changed=preparePackageSession(skill,skill.stage,{...option,resume:true},'a',s.audit)!
  await expect(runPackageRequest(changed,'extract','B',invoke,'m')).rejects.toThrow(/变化/)
  expect(invoke).toHaveBeenCalledOnce()
  expect(()=>preparePackageSession(skill,skill.stage,{...option,resume:true,instruction:'different'},'a',s.audit)).toThrow()
})
it.each(['{"tool":"read_skill_file\n}', '{"data":"abc', '{"a":"a\n","a":2}', '{"key":"v\n}\nextra','{"key":"v\n}\n{"other":42}'])('refuses incomplete, ambiguous or mixed data %s', async text=>{
  const s=preparePackageSession(demo(),'storyboard',option,'a')!
  const invoke=vi.fn(async()=>({text,modelKey:'m'}))
  await expect(runPackageRequest(s,'cards','A',invoke)).rejects.toThrow()
  expect(invoke).toHaveBeenCalledOnce();expect(s.audit.events).toEqual([])
})
