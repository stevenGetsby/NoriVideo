import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generationSource, generationPrefix, workflowFilename } from '@/lib/frameos/generation-source'
import { scriptChoices } from '@/components/batch-workflow/ScriptImport'
import { workflowGallery } from '@/lib/batch-workflow/gallery'
import type { AuthSession } from '@/lib/api-auth'

const db = vi.hoisted(() => ({ batchRun:{ findMany:vi.fn() }, project:{ findMany:vi.fn() }, user:{ findMany:vi.fn() } }))
vi.mock('@/lib/prisma',()=>({prisma:db}))
vi.mock('@/lib/api-errors',()=>({ ApiError: Error }))
vi.mock('@/lib/api-fetch',()=>({apiFetch:vi.fn()}))
const session = (role:string, actorId:string) => ({user:{id:'owner',workspaceOwnerId:'owner',actorId,role}} as AuthSession)
const list = (query:string, role='admin', id='owner')=>workflowGallery(session(role,id),new URLSearchParams(query))

describe('工作流列表权限',()=>{
  beforeEach(()=>{
    vi.resetAllMocks()
    db.project.findMany.mockResolvedValueOnce([{id:'p',name:'作品',work:{name:'项目'}}]).mockResolvedValue([])
    db.user.findMany.mockResolvedValue([{id:'writer',name:'甲'}])
    db.batchRun.findMany.mockResolvedValueOnce([{createdById:'writer'}]).mockResolvedValue(Array.from({length:25},(_,i)=>({id:String(i),projectId:'p',createdById:'writer'})))
  })
  it('先限定实际创建人、工作区和有效作品，再分页', async()=>{
    const data=await list('page=3&stage=storyboard&status=running','writer','writer')
    expect(db.batchRun.findMany.mock.calls[1][0]).toMatchObject({skip:48,take:25,where:{AND:[{createdById:'writer',userId:'owner',deletedAt:null,projectId:{in:['p']}},{status:'running',items:{some:{currentStage:'storyboard'}}}]}})
    expect(data.entries).toHaveLength(24);expect(data.more).toBe(true);expect(data.entries[0].group).toBe('甲 / 项目 / 作品')
  })
  it('成员不能请求团队范围',async()=>{
    await expect(list('scope=team','writer','writer')).rejects.toThrow('FORBIDDEN')
    expect(db.batchRun.findMany).not.toHaveBeenCalled()
  })
  it('管理账号默认本人，独立团队查看',async()=>{
    await list('');expect(db.batchRun.findMany.mock.calls[0][0].where.createdById).toBe('owner')
    await list('scope=team');expect(db.batchRun.findMany.mock.calls[2][0].where.createdById).toBeUndefined()
  })
  it('协作要求项目成员关系',async()=>{
    await list('scope=joined');expect(JSON.stringify(db.project.findMany.mock.calls[0][0])).toContain('members')
    expect(db.batchRun.findMany.mock.calls[0][0].where.createdById).toEqual({not:'owner'})
  })
  it('回收站仅展示可恢复的批次',async()=>{
    await list('scope=trash','writer','writer');expect(db.batchRun.findMany.mock.calls[0][0].where).toMatchObject({deletedAt:{not:null},createdById:'writer'})
  })
})

describe('旧记录与剧本库',()=>{
  it('来源与旧的队列和存储名分离',()=>{
    expect(generationPrefix(generationSource({source:'toolbox',params:{batchRunId:'r'}}),'video')).toBe('workflow-video')
    expect(generationSource({params:{canvasId:'c'}})).toBe('canvas')
    expect(generationSource({params:{canvasId:null}})).toBe('toolbox')
    expect(generationSource({params:{canvasId:'c',batchItemId:'i'}})).toBe('batch_workflow')
    expect(workflowFilename('../雪','第003镜',2,'mp4')).toBe('_雪_第003镜_V02.mp4')
    expect(Buffer.byteLength(workflowFilename('🌙'.repeat(90),'🌙'.repeat(90),1,'png'))).toBeLessThan(255)
  })
  it('不导入草稿、归档或转绘的总纲分镜',()=>{
    const sample={id:'s',title:'甲',type:'',createdAt:'',updatedAt:'',status:'available' as const,episodes:['剧本','总纲','分镜'].map(body=>({id:body,title:body,body}))}
    expect(scriptChoices([sample])).toHaveLength(3)
    expect(scriptChoices([{...sample,layout:'documents'},{...sample,status:'draft'},{...sample,status:'archived'}]).map(e=>e.body)).toEqual(['剧本'])
  })
})
