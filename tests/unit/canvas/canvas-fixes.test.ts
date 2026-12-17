import { it, expect, vi } from 'vitest'
import { mountedPersonalScope, sharedCopyMetadata } from '@/lib/frameos/inherit-scope'
import { readInheritAssetsRequest, inheritMaterialsIntoProject } from '@/lib/frameos/material-inherit-service'
import { canvasMaterialWhere } from '@/lib/frameos/canvas-material-scope'
import { generationFailure, specificFailure } from '@/lib/errors/generation-failure'
import { providerFailure } from '@/lib/errors/provider-failure'
import { canvasImageAspectRatioOptions, normalizeCanvasImageGenerationOptions, resolveSupportedResolution } from '@/lib/canvas/generator-options'
import { buildOpenLuxImageFields } from '@/lib/providers/openlux/image'
import { OPENLUX_IMAGE_SIZES } from '@/lib/providers/openlux/image-sizes'

it('allows only the current actor’s personal items persisted on the source canvases', async () => {
  const findMany = vi.fn(async () => [{ data:{ materialId:'own' } }, {data:null}, {data:{materialId:'own'}}])
  expect(await mountedPersonalScope({canvasNode:{findMany}} as never,'src','me')).toEqual({projectId:'personal', personalOwnerId:'me', id:{in:['own']}})
  expect(findMany).toHaveBeenCalledWith({where:{canvas:{projectId:'src'}},select:{data:true}})
  expect(sharedCopyMetadata({prompt:'private',voiceMaterialId:'abc',assetCategory:'prop',width:240},'me')).toEqual({assetAuthor:'me',assetShared:true,assetCategory:'prop',width:240})
})
it('requires explicit selection and rechecks membership at create time', async () => {
  const request=readInheritAssetsRequest({inheritSourceProjectId:'src',inheritMaterialIds:'["personal:own"]'})!
  expect(request).toEqual({sourceProjectId:'src',materialIds:['own'],personalIds:['own']})
  const createMany=vi.fn()
  const tx={project:{findFirst:async()=>({id:'src',name:'source'})},user:{findMany:async()=>[{id:'me'}]},canvasNode:{findMany:async()=>[{data:{materialId:'own'}}]},frameosMaterial:{findMany:vi.fn(async()=>[{id:'own',personalOwnerId:'me',metadata:{prompt:'secret',voiceMaterialId:'secret'},createdAt:new Date()}]),createMany}}
  const input={session:{user:{id:'me'}},targetProjectId:'dst',request}
  await inheritMaterialsIntoProject(tx as never,input as never)
  expect(tx.frameosMaterial.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({OR:[{projectId:'src',personalOwnerId:null,id:{notIn:['own']}},{AND:[{projectId:'personal',personalOwnerId:'me',id:{in:['own']}},{id:{in:['own']}}]}]})}))
  expect(createMany.mock.calls[0][0].data[0]).toMatchObject({projectId:'dst',personalOwnerId:null,metadata:{assetShared:true,inheritedFrom:{projectId:'src'}}})
  expect(JSON.stringify(createMany.mock.calls)).not.toContain('secret')
  tx.frameosMaterial.findMany.mockResolvedValueOnce([])
  await expect(inheritMaterialsIntoProject(tx as never,input as never)).rejects.toThrow('无法继承')
  expect(createMany).toHaveBeenCalledTimes(1)
})
it('keeps the inherited fallback inside the shared project boundary',()=>{
  const where=canvasMaterialWhere(['workspace'],'me',['p','personal'],'c')
  expect(where.OR![1]).toMatchObject({projectId:{in:['p']},personalOwnerId:null,OR:expect.arrayContaining([{metadata:{path:'$.inheritedFrom.materialId',gt:''}}])})
  expect(where.OR![0]).toEqual({projectId:'personal',personalOwnerId:'me'})
})
it('preserves diagnostic fields without echoing credentials or prompts',()=>{
  const error=providerFailure({error:{code:'invalid',message:'bad input',param:'images[2]',detail:{reason:'too wide'}},request_id:'trace-1',prompt:'private'},'fallback')
  expect(error).toBe('invalid: bad input · too wide [param: images[2]] [req: trace-1]')
  expect(providerFailure({message:'https://host/path?key=private token=private',metadata:{prompt:'private'}},'fallback')).not.toContain('private')
  expect(specificFailure('生成失败', error)).toBe(error)
  expect(generationFailure('External task polling timeout (1200s): hidden')).toContain('1200 秒')
  expect(generationFailure('VIDEO_DOWNLOAD_TIMEOUT')).toContain('180 秒')
  expect(generationFailure('Invalid `prisma.task.updateMany()` Lock wait timeout exceeded')).toContain('1205')
})
it('uses ratios by provider and model without dropping the 3K tier', () => {
  expect(canvasImageAspectRatioOptions('huimengi::nb-2.1')).toContain('1:8')
  expect(canvasImageAspectRatioOptions('huimengi::qwen-image-3.0')).not.toContain('21:9')
  expect(canvasImageAspectRatioOptions('bopbop::gpt-image-2.5-sunburst')).toHaveLength(7)
  expect(resolveSupportedResolution('3K','2K',['2k','3k'])).toBe('3k')
  expect(() => normalizeCanvasImageGenerationOptions({aspectRatio:'1:8'}, {modelKey:'openlux::gpt-image-2.5-flare'})).toThrow()
})
it('keeps ratio and quality and drops even stale advertised resolution tiers for flare',()=>{
  expect(normalizeCanvasImageGenerationOptions({aspectRatio:'9:16',quality:'high',resolution:'2K'},{modelKey:'openlux::gpt-image-2.5-flare',allowedResolutions:['1K']})).toEqual({aspectRatio:'9:16',quality:'high'})
  expect(OPENLUX_IMAGE_SIZES['9:16'][0]).toBe('1152x2048')
  const settings = {modelKey:'openlux::gpt-image-2.5-flare'}
  expect(() => normalizeCanvasImageGenerationOptions({aspectRatio:'9:16',size:'3840x2160'},settings)).toThrow('不匹配')
  for (const [aspectRatio, sizes] of Object.entries(OPENLUX_IMAGE_SIZES)) {
    const [a,b] = aspectRatio.split(':').map(Number)
    for (const size of sizes) {
      const [w,h] = size.split('x').map(Number)
      expect(w*b).toBe(h*a)
      expect(w%16+h%16).toBe(0)
      expect(Math.max(w,h)).toBeLessThanOrEqual(3840)
      expect(Math.max(w,h)/Math.min(w,h)).toBeLessThanOrEqual(3)
      expect(w*h).toBeGreaterThanOrEqual(655360)
      expect(w*h).toBeLessThanOrEqual(8294400)
      const options = normalizeCanvasImageGenerationOptions({aspectRatio,size,resolution:'2K'},settings)
      expect(options).toEqual({aspectRatio,size,quality:'high'})
      const body = buildOpenLuxImageFields({prompt:'test',options})
      expect(body.size).toBe(size)
      expect(body).not.toHaveProperty('resolution')
    }
  }
})
