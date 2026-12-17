import { expect, it, vi } from 'vitest'
import { businessTotals } from '@/lib/billing/business-totals'
const db = vi.hoisted(()=>({balanceFreeze:{findMany:vi.fn()},$queryRaw:vi.fn()}))
vi.mock('@/lib/prisma',()=>({prisma:db}))
it('uses the paying account freeze for legacy shared queues and counts each charge once',async()=>{
  const row = {userId:'u',description:null,taskType:'toolbox_video',billingMeta:null,freezeId:'f'}
  db.balanceFreeze.findMany.mockResolvedValue([{id:'f',userId:'u',taskId:'t'},{id:'x',userId:'other',taskId:'t'}])
  db.$queryRaw.mockResolvedValue([{id:'t',source:'toolbox',params:{batchRunId:'r'}},{id:'c',source:'toolbox',params:{canvasId:'p'}}])
  expect(await businessTotals([{row,amount:0.15},{row:{...row,freezeId:'x'},amount:0.1},
    {row:{...row,freezeId:null,billingMeta:'{"taskId":"c"}'},amount:0.2},
    {row:{...row,taskType:'workflow_batch-workflow.storyboard.chunk_1'},amount:0.45},
  ])).toEqual([{name:'视频工作流',amount:0.6},{name:'画布',amount:0.2},{name:'来源待核实',amount:0.1}])
})
