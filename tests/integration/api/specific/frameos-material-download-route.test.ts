import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMockRequest } from '../../../helpers/request'
const mock = vi.hoisted(() => ({
  $queryRaw: vi.fn(async () => []),
  user: { findMany: vi.fn(), findUnique: vi.fn() },
  project: { findFirst: vi.fn(), findUnique: vi.fn() },
  novelPromotionProject: { findUnique: vi.fn() },
  frameosMaterial: { findFirst: vi.fn(), count: vi.fn() },
  frameosToolboxAsset: { findFirst: vi.fn(), count: vi.fn() },
  canvasNode: { findFirst: vi.fn() },
}))
const sign = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: mock }))
vi.mock('@/lib/api-auth', () => ({
  requireUserAuth: async () => ({ session: { user: { id: 'owner', actorId: 'downloader', name: '下载者', role: 'admin', workspaceOwnerId: 'owner' } } }),
  isErrorResponse: (value: unknown) => value instanceof Response,
}))
vi.mock('@/lib/storage', () => ({
  getSignedObjectUrl: sign,
  toFetchableUrl: (value: string) => value,
  extractStorageKey: (value: string) => value?.startsWith('video/') ? value : null,
}))
import { GET } from '@/app/api/frameos/materials/[materialId]/download/route'
const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)
const context = { params: Promise.resolve({ materialId: 'video-material' }) }
describe('named video downloads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mock.user.findMany.mockResolvedValue([{ id: 'owner' }])
    mock.project.findFirst.mockResolvedValue({ id: 'project' })
    mock.project.findUnique.mockResolvedValue({ name: '第008集', work: { name: '机甲三国' } })
    mock.novelPromotionProject.findUnique.mockResolvedValue({ exportNamingTemplate: null })
    mock.frameosMaterial.count.mockResolvedValue(1)
    mock.frameosToolboxAsset.findFirst.mockResolvedValue(null)
    mock.frameosMaterial.findFirst.mockResolvedValue({ id: 'video-material', projectId: 'project', title: '测试', ownerName: '马俊', type: 'video', createdAt: new Date(), storageKey: 'video/test.mp4', metadata: {} })
    sign.mockResolvedValue('https://tos.example/video/test.mp4')
    fetchMock.mockResolvedValue(new Response('test-video', { status: 200, headers: { 'content-length': '10' } }))
  })
  it('streams the object with the parent project and generating creator name', async () => {
    const response = await GET(buildMockRequest({ path: '/api/frameos/materials/video-material/download', method: 'GET' }), context)
    expect(response.status).toBe(200)
    expect(decodeURIComponent(response.headers.get('x-nori-filename')!)).toBe('机甲三国_测试_视频001_马俊.mp4')
    expect(response.headers.get('content-disposition')).toContain("filename*=UTF-8''")
    expect(await response.text()).toBe('test-video')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('names a legacy workflow shot without moving its stored object', async () => {
    mock.frameosToolboxAsset.findFirst.mockResolvedValueOnce({source:'toolbox',params:{batchRunId:'run',title:'旧作品 · 镜3 · Take 2',shotIndex:3,takeIndex:2}})
    const response = await GET(buildMockRequest({ path: '/api/frameos/materials/video-material/download', method:'GET',query:{mode:'url'} }),context)
    expect(await response.json()).toMatchObject({filename:'旧作品_第003镜_V02.mp4',url:'https://tos.example/video/test.mp4'})
  })
  it('returns a signed direct url in mode=url without proxying bytes', async () => {
    const response = await GET(buildMockRequest({ path: '/api/frameos/materials/video-material/download', method: 'GET', query: { mode: 'url' } }), context)
    expect(response.status).toBe(200)
    const payload = await response.json() as { url: string; filename: string }
    expect(payload.url).toBe('https://tos.example/video/test.mp4')
    expect(payload.filename).toBe('机甲三国_测试_视频001_马俊.mp4')
    expect(sign).toHaveBeenCalledWith('video/test.mp4', 600, expect.objectContaining({ responseContentDisposition: expect.stringContaining("filename*=UTF-8''") }))
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('downloads the generating actor\'s personal material without a project row', async () => {
    mock.frameosMaterial.findFirst.mockResolvedValueOnce({ id: 'video-material', projectId: 'personal', personalOwnerId: 'downloader', title: '首尾帧成片', ownerName: '下载者', type: 'video', createdAt: new Date(), storageKey: 'video/test.mp4', metadata: {} })
    const response = await GET(buildMockRequest({ path: '/api/frameos/materials/video-material/download', method: 'GET' }), context)
    expect(response.status).toBe(200)
    expect(mock.project.findFirst).not.toHaveBeenCalled()
    expect(await response.text()).toBe('test-video')
  })
  it('keeps another member\'s personal material inaccessible', async () => {
    mock.frameosMaterial.findFirst.mockResolvedValueOnce({ id: 'video-material', projectId: 'personal', personalOwnerId: 'other-member', title: '别人的成片', type: 'video', createdAt: new Date(), storageKey: 'video/test.mp4', metadata: {} })
    expect((await GET(buildMockRequest({ path: '/api/frameos/materials/video-material/download', method: 'GET' }), context)).status).toBe(404)
    expect(mock.project.findFirst).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })
  it('never fetches storage when project access is denied', async () => {
    mock.project.findFirst.mockResolvedValueOnce(null)
    expect((await GET(buildMockRequest({ path: '/api/frameos/materials/video-material/download', method: 'GET' }), context)).status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })
  it('does not download deleted/inaccessible materials or arbitrary external URLs', async () => {
    mock.frameosMaterial.findFirst.mockResolvedValueOnce(null)
    expect((await GET(buildMockRequest({ path: '/api/frameos/materials/video-material/download', method: 'GET' }), context)).status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })
  it('allows admin to download a subaccount-generated image from a readable canvas node', async () => {
    mock.frameosMaterial.findFirst.mockResolvedValueOnce({
      id: 'image-material',
      userId: 'owner',
      projectId: 'personal',
      personalOwnerId: 'other-member',
      title: '子账号生图',
      type: 'image',
      source: 'toolbox',
      createdAt: new Date(),
      storageKey: 'images/subaccount-output.png',
      metadata: {},
    })
    mock.canvasNode.findFirst.mockResolvedValueOnce({ id: 'node-img-1' })
    mock.frameosToolboxAsset.findFirst.mockResolvedValueOnce({ resultUrl: 'images/subaccount-output.png' })
    fetchMock.mockResolvedValueOnce(new Response('test-image', { status: 200, headers: { 'content-length': '10' } }))

    const response = await GET(
      buildMockRequest({
        path: '/api/frameos/materials/image-material/download',
        method: 'GET',
        query: { projectId: 'project', canvasId: 'canvas-1', nodeId: 'node-img-1' },
      }),
      { params: Promise.resolve({ materialId: 'image-material' }) },
    )
    expect(response.status).toBe(200)
    expect(mock.canvasNode.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'node-img-1', canvasId: 'canvas-1', type: 'image' }),
    }))
    expect(decodeURIComponent(response.headers.get('x-nori-filename')!)).toBe('画布图片-image-material.png')
    expect(await response.text()).toBe('test-image')
  })
  it('allows admin to download a subaccount toolbox output without canvasId/nodeId when backed by a readable project asset', async () => {
    mock.frameosMaterial.findFirst.mockResolvedValueOnce({
      id: 'video-material',
      userId: 'owner',
      projectId: 'personal',
      personalOwnerId: 'other-member',
      title: '子账号成片',
      type: 'video',
      source: 'toolbox',
      createdAt: new Date(),
      storageKey: 'video/subaccount.mp4',
      metadata: {},
    })
    mock.frameosToolboxAsset.findFirst.mockResolvedValueOnce({ projectId: 'project', resultUrl: 'video/subaccount.mp4' })
    fetchMock.mockResolvedValueOnce(new Response('test-video', { status: 200, headers: { 'content-length': '10' } }))

    const response = await GET(
      buildMockRequest({
        path: '/api/frameos/materials/video-material/download',
        method: 'GET',
        query: { projectId: 'personal' },
      }),
      context,
    )
    expect(response.status).toBe(200)
    expect(mock.project.findFirst).toHaveBeenCalled()
    expect(decodeURIComponent(response.headers.get('x-nori-filename')!)).toBe('画布视频-video-material.mp4')
    expect(await response.text()).toBe('test-video')
  })
  it('rejects a subaccount toolbox output when the backing project is unreadable or storageKey mismatches', async () => {
    mock.frameosMaterial.findFirst.mockResolvedValueOnce({
      id: 'image-material',
      userId: 'owner',
      projectId: 'personal',
      personalOwnerId: 'other-member',
      title: '子账号生图',
      type: 'image',
      source: 'toolbox',
      createdAt: new Date(),
      storageKey: 'images/subaccount-output.png',
      metadata: {},
    })
    mock.frameosToolboxAsset.findFirst.mockResolvedValueOnce({ projectId: 'project', resultUrl: 'images/other.png' })
    const mismatchRes = await GET(
      buildMockRequest({ path: '/api/frameos/materials/image-material/download', method: 'GET' }),
      { params: Promise.resolve({ materialId: 'image-material' }) },
    )
    expect(mismatchRes.status).toBe(404)

    mock.frameosMaterial.findFirst.mockResolvedValueOnce({
      id: 'image-material',
      userId: 'owner',
      projectId: 'personal',
      personalOwnerId: 'other-member',
      title: '子账号生图',
      type: 'image',
      source: 'toolbox',
      createdAt: new Date(),
      storageKey: 'images/subaccount-output.png',
      metadata: {},
    })
    mock.frameosToolboxAsset.findFirst.mockResolvedValueOnce({ projectId: 'project-hidden', resultUrl: 'images/subaccount-output.png' })
    mock.project.findFirst.mockResolvedValueOnce(null)
    const unreadableRes = await GET(
      buildMockRequest({ path: '/api/frameos/materials/image-material/download', method: 'GET' }),
      { params: Promise.resolve({ materialId: 'image-material' }) },
    )
    expect(unreadableRes.status).toBe(404)
  })
})
