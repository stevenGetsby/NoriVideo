import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { parseJsonRecord } from '@/lib/workspace/internal-record-visibility'
import { generationSource } from '@/lib/frameos/generation-source'

type Charge = { taskType:string|null; billingMeta:string|null; description:string|null; freezeId?:string|null; userId:string }
const labels = {batch_workflow:'视频工作流',canvas:'画布',writer:'剧本库',toolbox:'工具箱',other:'其他',unknown:'来源待核实'}
type Origin = keyof typeof labels
function evidence(row:Charge): {origin:Origin; taskId?:string} {
  const meta = parseJsonRecord(row.billingMeta)
  const type = (row.taskType || row.description || '').toLowerCase()
  if (meta?.workflowSource === 'batch_workflow' || meta?.billingOrigin === 'batch-workflow' || meta?.batchRunId || /^batch[_-]workflow|^workflow_/.test(type)) return {origin:'batch_workflow'}
  if (meta?.canvasId || type.startsWith('canvas_')) return {origin:'canvas'}
  if (/^video[_-]repaint/.test(type)) return {origin:'writer'}
  if (!type.startsWith('toolbox_')) return {origin:'other'}
  const id = meta?.taskId || meta?.billingKey
  return {origin:'unknown',taskId:typeof id === 'string' ? id : undefined}
}

// Only enrich already-authorized ledger rows. Never fetch prompts or payment details.
export async function chargeOrigins(rows:Charge[]):Promise<Origin[]> {
  const charges = rows.map(evidence)
  const unresolved = rows.filter((row,i)=>charges[i].origin==='unknown' && row.freezeId)
  const freezes = new Map<string,string>()
  for (let i=0;i<unresolved.length;i+=1000) {
    const links = await prisma.balanceFreeze.findMany({where:{id:{in:unresolved.slice(i,i+1000).map(r=>r.freezeId!)}},select:{id:true,userId:true,taskId:true}})
    for (const f of links) if (f.taskId) freezes.set(`${f.userId}:${f.id}`,f.taskId)
  }
  const tasks = rows.map((row,i)=>charges[i].origin==='unknown' ? freezes.get(`${row.userId}:${row.freezeId}`) || charges[i].taskId : undefined)
  const ids = [...new Set(tasks.filter((id):id is string=>Boolean(id)))]
  const linked = new Map<string,Origin>()
  for (let i=0;i<ids.length;i+=1000) {
    const assets = await prisma.$queryRaw<Array<{id:string;source:string;params:unknown}>>(Prisma.sql`
      SELECT t.id, a.source, JSON_OBJECT('batchRunId',a.params->'$.batchRunId',
        'batchItemId',a.params->'$.batchItemId','canvasId',a.params->'$.canvasId') AS params
      FROM tasks t JOIN frameos_toolbox_assets a ON a.id=t.targetId
      WHERE t.targetType='FrameosToolboxAsset' AND t.id IN (${Prisma.join(ids.slice(i,i+1000))})`)
    for (const a of assets) linked.set(a.id,generationSource(a))
  }
  return charges.map((c,i)=>linked.get(tasks[i] || '') || c.origin)
}

export async function businessTotals(rows:{row:Charge; amount:number}[]) {
  const origins = await chargeOrigins(rows.map(c=>c.row))
  const totals = new Map<string,number>()
  rows.forEach(({amount},i)=>{
    const name = labels[origins[i]]
    totals.set(name,(totals.get(name)||0)+amount)
  })
  return [...totals].map(([name,amount])=>({name,amount:Number(amount.toFixed(6))})).sort((a,b)=>b.amount-a.amount)
}
