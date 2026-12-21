import { expect, it } from 'vitest'
import { verifyEvidence } from '@/lib/batch-workflow/skill-verification'
import { revisionPlan, revisionView, applyRevision, type RevisionResult } from '@/lib/batch-workflow/rewrite-revision'
import { reviewKey } from '@/lib/batch-workflow/rewrite-review'
import { formatRewrittenScriptSegments, type BatchItemDTO, type RewrittenScriptArtifact } from '@/lib/batch-workflow/types'

const quote='Label moved to shelf'
const row=(rule:string, scene:number, result='fixed', text=quote)=>({rule,scene,result,quote:text,finding:'Check the recorded placement.'})
const proposed=(scene:number)=>({scene,field:'visualAction' as const,before:'Door closed',after:quote,reason:'Update position'})
function sample(){
  const script={title:'Map',characters:[{name:'Lin',voiceTone:'Quiet and slow'}],scenes:[1,2,5,8].map(sceneIndex=>({sceneIndex,visualAction:'Door closed',dialogue:'The map is still missing',location:'Port',durationSec:10,beat:'Map'}))} as RewrittenScriptArtifact
  script.fullScriptText=formatRewrittenScriptSegments(script)
  const input=reviewKey('Old harbor map',script)
  const report={input,createdAt:'today',skillId:'demo',version:1,edits:[],issues:[],checks:[{rule:'Origin',result:'issue',scenes:[1,2],evidence:'Which shelf?'},{rule:'Map',result:'issue',scenes:[5,8],evidence:'Missing map'}]}
  const request={review:'today',rules:['Origin','Map'],limit:2 as const}
  const edits=[1,2,5].map(proposed)
  const verification=[row('Origin',1),row('Map',8,'issue','map is still missing'),...edits.map(e=>row(`${e.scene}/visualAction`,e.scene))]
  const result:RevisionResult={...request,input,createdAt:'later',raw:[JSON.stringify({edits}),JSON.stringify({verification})],modelKey:'demo',edits:[],issues:['legacy'],verification:[],calls:2}
  const item={stageOutputs:{script_analysis:{fullScriptText:'Old harbor map'},script_rewrite:script,rewriteReview:report,rewriteRevision:result,packageReports:{script_rewrite:{skillId:'demo',version:1,turns:[]}}}} as unknown as BatchItemDTO
  return {item,request,edits,verification,result,script}
}
it('resolves evidence in an unrelated skill without relying on workflow rule names',()=>{
  const docs=[{source:'asset',label:'Map layer',text:'Old harbor drawing'}]
  const rows=verifyEvidence([{rule:'placement'}],[{...row('placement',0,'issue','harbor drawing'),source:'asset'}],docs)
  expect(rows[0]).toMatchObject({result:'issue',origin:'Map layer'})
})
it('recovers historical evidence and validates each field and dependency independently',()=>{
  const {item,verification,result,script}=sample()
  verification[3].quote='wrong quote'
  result.raw[1]=JSON.stringify({verification})
  const view=revisionView(item)!
  expect(view.verification).toHaveLength(5)
  expect(view.verification[1]).toMatchObject({result:'issue',origin:expect.stringContaining('8')})
  expect(view.verification[3].result).toBe('unknown')
  expect(view.edits.map(e=>e.scene)).toEqual([5])
  expect(view.groups?.map(g=>g.ready)).toEqual([false,true])
  expect(result.edits).toEqual([])
  script.scenes[0].dialogue='another version'
  expect(revisionView(item)).toBeUndefined()
})
it('locks accepted changes on paid continuation, rejects stale requests and unverified changes',()=>{
  const {item,request,edits}=sample()
  const next={...request,rules:['Map'],continueFrom:'later'}
  expect(()=>revisionPlan(item,{...next,continueFrom:'old'})).toThrow()
  expect(()=>revisionPlan(item,{...next,rules:['Origin']})).toThrow()
  const p=revisionPlan(item,next)
  expect(p.propose).toContain(quote)
  expect(()=>p.parseProposal(JSON.stringify({edits:[edits[2]]}))).toThrow()
  expect(p.carried.find(c=>c.scene===1)?.dependsOn).toContain('2/visualAction')
  const v=p.verify([proposed(8)])
  expect(JSON.parse(v.prompt.split('\n').at(-1)!).edits).toHaveLength(4)
})
it('allows one-call rechecks only on the complete stored proposal and the matching report',()=>{
  const {item,request}=sample()
  const next={...request,continueFrom:'later',recheck:true}
  expect(()=>revisionPlan(item,{...next,rules:['Map']})).toThrow()
  const p=revisionPlan(item,next)
  expect(p.verify([]).edits).toHaveLength(3)
  expect(()=>revisionPlan(item,{...request,fields:['sceneIndex']})).toThrow()
  expect(()=>revisionPlan(item,{...request,fields:null})).toThrow()
})
it('isolates missing, malformed and duplicated claims without trusting cross-field quotes',()=>{
  const {verification,result,item}=sample()
  result.raw[1]=JSON.stringify({verification:[verification[0],verification[1],verification[2],verification[2],null,verification[4],row('Extra',1)]})
  const view=revisionView(item)!
  expect(view.verification.map(v=>v.result)).toEqual(['fixed','issue','unknown','unknown','fixed'])
  expect(view.edits.map(e=>e.scene)).toEqual([5])
  result.issues=['模型返回被截断，未采用修订。']
  expect(revisionView(item)?.edits).toEqual([])
})
it('requires the complete quoted duration and a valid dependency graph',()=>{
  const {item,request}=sample()
  const p=revisionPlan(item,{...request,fields:['durationSec']})
  const edit={...proposed(1),field:'durationSec',before:'10',after:'12',dependsOn:['5/location']}
  const plan=p.verify(p.parseProposal(JSON.stringify({edits:[edit]})))
  const parsed=plan.parse(JSON.stringify({verification:[row('Origin',1,'fixed','12'),row('1/durationSec',1,'fixed','12')]}))
  expect(parsed.verification[0].result).toBe('fixed')
  expect(parsed.edits).toEqual([])
})
it('recovers archived entries without attaching another draft or mutating its stored raw pair',()=>{
  const {item,script,result}=sample()
  const history={script,scriptRevision:3,revision:3,review:item.stageOutputs.rewriteReview,revisionResult:result,archivedAt:'then',reason:'保存' as const}
  item.stageOutputs.script_rewrite={...script,title:'Other'}
  expect(revisionView(item)).toBeUndefined()
  expect(revisionView(item,history)?.verification).toHaveLength(5)
  expect(result.verification).toEqual([])
})
it('keeps independent authorized proposals while rejecting a protected or out-of-scope field',()=>{
  const {item,request}=sample()
  const p=revisionPlan(item,request)
  const issues:string[]=[]
  const edits=p.parseProposal(JSON.stringify({edits:[proposed(1),{...proposed(2),after:'赠送五盒并包邮'},proposed(99)]}),issues)
  expect(edits).toEqual([proposed(1)])
  expect(issues).toHaveLength(2)
  expect(p.verify(edits).edits).toHaveLength(1)
})
it('distinguishes source, character and outline evidence from a misattributed scene',()=>{
  const docs=[{source:'cast',label:'Lin',text:'Quiet and slow'},{source:'source',label:'Source',text:'Old harbor map'},{source:'outline',label:'Plan',text:'Travel by night'}]
  const targets=['Voice','Goal','Route'].map(rule=>({rule,eligible:[]}))
  const rows=verifyEvidence(targets,[row('Voice',0,'issue','Quiet and slow'),row('Goal',0,'issue','Old harbor map'),row('Route',9,'issue','Travel by night')],docs)
  expect(rows.map(x=>x.origin)).toEqual(['Lin','Source','Plan'])
  expect(rows[2].warning).toBeTruthy()
  expect(rows.filter(x=>x.result==='fixed')).toHaveLength(0)
})
it('enforces opt-in permissions, exact originals and duration bounds',()=>{
  const {item,request,script}=sample()
  const d={...proposed(1),field:'durationSec',before:'10',after:'12'}
  const voice={...proposed(2),field:'voiceTone',character:'Lin',before:'Quiet and slow',after:'Speak quietly'}
  const text=JSON.stringify({edits:[d,voice]})
  expect(()=>revisionPlan(item,request).parseProposal(text)).toThrow()
  const plan=revisionPlan(item,{...request,fields:['durationSec','voiceTone']})
  expect(()=>plan.parseProposal(text.replace('"12"','"181"'))).toThrow()
  expect(()=>plan.parseProposal(text.replace('"Lin"','"Nobody"'))).toThrow()
  const updated=applyRevision(script,plan.parseProposal(text))!
  expect(updated.characters[0].voiceTone).toBe('Speak quietly')
  expect(updated.estimatedDurationSec).toBe(42)
  expect(script.scenes[0].durationSec).toBe(10)
})
