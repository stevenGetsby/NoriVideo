import { convert } from '@/lib/skill-agent/artifacts.mjs'
import { compactStage4UnitPayload } from '@/lib/batch-workflow/executor'
import { describe, expect, it } from 'vitest'
import { formatRewrittenScriptSegments as format, parseSegmentedRewrittenScript as parse, type BatchItemDTO } from '@/lib/batch-workflow/types'
import { diffS2Scenes } from '@/components/batch-workflow/stages/_helpers'
import { continuityWarnings } from '@/lib/batch-workflow/rewrite-continuity'
import { stageConflict, shotWarnings, resolveReuse, scriptIdentity } from '@/lib/batch-workflow/stage-integrity'
import { discoverSteps, runSteps } from '@/lib/batch-workflow/skill-steps'
const scene={sceneIndex:1,sourceBeatId:'1-2',location:'展厅，夜',beat:'借阅',visualAction:'林青推门。',dialogue:'林青：你好。',durationSec:10}
const scenes=[scene,{...scene,sceneIndex:2,sourceBeatId:'3',visualAction:'林青点头。'}]
const beats=[1,2,3].map(beatIndex=>({beatIndex,timecode:'00:09-00:18'})) as any
const script={scenes,fullScriptText:'',characters:[{name:'林青'},{name:'于墨'}]}
const item={stageStates:{},stageOutputs:{script_rewrite:script,asset_extraction:{items:['John','June'].map(name=>({kind:'character',id:name,name}))}}} as unknown as BatchItemDTO
describe('round 8 contracts',()=>{
 it('round trips and keeps a cumulative clock',()=>{
  const text=format(script,beats); expect(text).toContain('00:10-00:20');expect(parse(text,scenes)).toEqual(scenes)
  const edited=parse(text.replace('你好','再见'),scenes);expect(edited[1]).toEqual(scenes[1]);expect(edited[0].visualAction).toBe(scene.visualAction)
  expect(diffS2Scenes(scenes,beats)).toEqual({aligned:2,added:0,removed:0,unaligned:0})
 })
 it('checks identity even after stale was cleared',()=>{
  expect(stageConflict(item,'storyboard')).toContain('林青');expect(stageConflict(item,'video_gen')).toContain('林青');expect(stageConflict(item,'asset_extraction')).toBe('')
  expect(shotWarnings(item,[{shotIndex:1,videoPrompt:'林青走进展厅',referencedAssetIds:[]} as any]).join()).toContain('林青')
 })
 it('supports deliberate reuse without overwriting source identities',()=>{
  const config={roles:{John:'林青'},excluded:['June']}
  const {selected}=resolveReuse(item,config)
  expect(selected.map(a=>a.name)).toEqual(['John'])
  expect(item.stageOutputs.asset_extraction?.items).toHaveLength(2)
  expect(shotWarnings(item,[{shotIndex:1,videoPrompt:'林青走进展厅',referencedAssetIds:['John']} as any],config)).toEqual([])
  expect(()=>resolveReuse(item,{roles:{John:'someone else'},excluded:[]})).toThrow()
  expect(()=>resolveReuse(item,{roles:{John:'于墨'},excluded:['John']})).toThrow()
  expect(()=>resolveReuse(item,{roles:{},excluded:['wrong-id']})).toThrow()
  expect(scriptIdentity(item)).not.toBe(scriptIdentity({...item,stageOutputs:{},inputPayload:{pastedScript:'Text only'} as any}))
  expect(shotWarnings(item,[{shotIndex:2,videoPrompt:'左手拿起名片，右手还捏着名片。',referencedAssetIds:[]} as any]).join()).toContain('换手')
 })
 it('detects conflicting visible text, same scene access and hand count',()=>{
  const warnings=continuityWarnings([{...scene,visualAction:'两手按住桌面，另一只手拿笔。走上二楼卧室。',dialogue:'不用爬楼',onscreenText:'通知：周一'}, {...scenes[1],onscreenText:'通知：周三'}]);expect(warnings.length).toBeGreaterThanOrEqual(3)
 })
 it('leaves overlays for post-production, preserves direction and separates speech from a reaction',()=>{
  const sceneFields={highlightNote:'look left',onscreenText:'Room 1',sourceBeatId:'1-2'}
  const promptScene=compactStage4UnitPayload({unitIndex:1,payload:sceneFields,durationSec:5,label:'room'} as any)
  expect(promptScene).toMatchObject({highlightNote:'look left',sourceBeatId:'1-2'})
  expect(promptScene).not.toHaveProperty('onscreenText')
  expect(sceneFields.onscreenText).toBe('Room 1')
  const report=convert('storyboard',{shots:[{shotId:'s',shotIndex:1,sceneIndex:1,durationSec:10,referencedAssetIds:[],videoPrompt:'00:00-00:01 她说“这张卡片真的很好看”，他听到“卡片”抬头。00:01-00:10 他说“谢谢”。'}]},{scenes:[{sceneIndex:1,dialogue:'女：“这张卡片真的很好看”\n男：“谢谢”'}],items:[]})
  expect(report.issues.join()).toContain('对白偏快');expect(report.issues.join()).not.toContain('与确认稿不一致')
 })
 it('recognizes ordered natural language workflows only in scope',()=>{
  expect(discoverSteps('Write a list.')).toEqual([])
  expect(discoverSteps('## Workflow\n1. Extract dates\n2. Review dates\n## Examples\n1. Ignore')).toEqual(['Extract dates','Review dates'])
  expect(discoverSteps('## 工作流程\n1. 提取地点\n2. 核对地点')).toHaveLength(2)
 })
 it('passes each verified result forward and stops on missing evidence',async()=>{
  const inputs:string[]=[];await runSteps(['Extract','Review'],'Blue River',async request=>{inputs.push(request);return {finding:'river found',quote:'Blue River',result:'pass'}})
  expect(inputs[1]).toContain('river found');await expect(runSteps(['Extract'],'Blue River',async()=>({finding:'all good',quote:'Red River',result:'pass'}))).rejects.toThrow()
 })
})
