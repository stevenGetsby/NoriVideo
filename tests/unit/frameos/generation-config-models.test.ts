import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMockRequest } from '../../helpers/request'

vi.mock('@/lib/billing/enterprise-store',()=>({customerPrice: async()=>null}))
const defaultsMock = vi.hoisted(() => vi.fn())
const configMock = vi.hoisted(() => vi.fn())
const audioAvailabilityMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/api-auth', () => ({
  isErrorResponse: (value: unknown) => value instanceof Response,
  requireUserAuth: async () => ({ session: { user: { id: 'user-1' } } }),
  requireProjectAuthLight: async () => ({ session: { user: { id: 'user-1' } } }),
}))
vi.mock('@/lib/config-service', () => ({
  getUserModelConfig: defaultsMock,
  getProjectModelConfig: defaultsMock,
}))
vi.mock('@/lib/platform-services/config', () => ({ getPlatformServiceConfigResponse: configMock }))
vi.mock('@/lib/platform-services/health', () => ({ getLatestServiceHealth: async () => [] }))
vi.mock('@/lib/audio/provider', () => ({ resolveAudioGenerationAvailability: audioAvailabilityMock }))
vi.mock('@/lib/model3d/frameos-3d-provider', () => ({
  getFrameos3DModelAvailability: () => ({ modelKey: 'nori::model3d', name: 'model3d', available: false }),
}))

const storage = { type: 'tos', endpoint: '', publicEndpoint: '', region: '', bucket: '', forcePathStyle: false, hasAccessKey: false, hasSecretKey: false }

describe('/api/frameos/generation-config real model names', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('KUAIZI_API_KEY', 'test-key')
    vi.stubEnv('OPENLUX_API_KEY', 'test-key')
    configMock.mockReturnValue({
      sourceFile: 'fixture.json',
      updatedAt: null,
      providers: [{ id: 'kuaizi', name: 'provider', hasApiKey: true }, { id: 'openlux', name: 'provider', hasApiKey: true }],
      models: [
        { provider: 'kuaizi', modelId: 'doubao-seedance-2-5-260628', modelKey: 'kuaizi::doubao-seedance-2-5-260628', name: 'Seedance 2.5', type: 'video' },
        { provider: 'kuaizi', modelId: 'doubao-seedance-2-0-fast-260128', modelKey: 'kuaizi::doubao-seedance-2-0-fast-260128', name: 'Unrouted', type: 'video' },
        { provider: 'openlux', modelId: 'gpt-image-2.5-sunburst', modelKey: 'openlux::gpt-image-2.5-sunburst', name: 'GPT Image', type: 'image' },
      ],
      defaultModels: {},
      businessModels: [
        { key: 'nori::norivideo2.5', name: 'LanMiaoTV 2.5', description: '', type: 'video', tier: 'pro' },
        { key: 'nori::nori-image-pro', name: 'nori-image-pro', description: '', type: 'image', tier: 'pro' },
        { key: 'nori::nori-image', name: 'nori-image', description: '', type: 'image', tier: 'standard' },
      ],
      modelRouting: {
        'nori::norivideo2.5': 'kuaizi::doubao-seedance-2-5-260628',
        'nori::nori-image-pro': 'openlux::gpt-image-2.5-sunburst',
      },
      storage,
    })
    defaultsMock.mockResolvedValue({
      analysisModel: null,
      characterModel: 'nori::nori-image-pro',
      locationModel: null,
      editModel: null,
      storyboardModel: null,
      videoModel: 'nori::norivideo2.5',
      audioModel: null,
      videoRatio: '16:9',
      videoResolution: '720p',
    })
    audioAvailabilityMock.mockResolvedValue({ modes: ['tts'], available: false, unavailableReason: 'not under test', runtimeModelKey: null })
  })

  it('returns only the published customer names for enabled catalog routes', async () => {
    const config = configMock()
    configMock.mockReturnValue({ ...config, catalogRoutes: [
      {key:'nori::norivideo2.5',type:'video',displayName:'视频增强',targetModelKey:config.modelRouting['nori::norivideo2.5'],enabled:true,sortOrder:0},
      {key:'nori::nori-image-pro',type:'image',displayName:'图片增强',targetModelKey:config.modelRouting['nori::nori-image-pro'],enabled:true,sortOrder:1},
    ] })
    const { GET } = await import('@/app/api/frameos/generation-config/route')
    const response = await GET(buildMockRequest({ path: '/api/frameos/generation-config', method: 'GET' }), { params: Promise.resolve({}) })
    expect(response.status).toBe(200)
    const body = await response.json() as { videoModels: Array<Record<string, unknown>>; imageModels: Array<Record<string, unknown>> }
    expect(body.videoModels).toHaveLength(1)
    expect(body.videoModels[0]).toMatchObject({
      modelKey: 'nori::norivideo2.5',
      name: '视频增强',
    })
    expect(body.imageModels).toHaveLength(1)
    expect(body.imageModels[0]).toMatchObject({
      modelKey: 'nori::nori-image-pro',
      name: '图片增强',
    })
    for (const model of [...body.videoModels, ...body.imageModels]) {
      expect(model).not.toHaveProperty('runtimeModelKey')
      expect(model).not.toHaveProperty('provider')
      expect(model).not.toHaveProperty('tier')
      expect(model.name).not.toMatch(/LanMiaoTV|nori-image-pro| · (?:Mini|Fast|标准|Pro)/i)
    }
  })

  it('lists keyed provider models only for an explicitly authorized internal viewer', async () => {
    configMock.mockReturnValue({
      internalModelViewUserIds: ['user-1'],
      internalModelTeamOwnerIds: [],
      modelEnabled: { 'kuaizi::doubao-seedance-2-5-260628':true, 'ailink::seedance_v2.5_full':true, 'ailink::vig-S2.5-480-秒':true },
      sourceFile: 'fixture.json',
      updatedAt: null,
      providers: [
        { id: 'kuaizi', name: 'provider', hasApiKey: true },
        { id: 'ailink', name: 'provider', hasApiKey: true },
      ],
      models: [
        { provider: 'kuaizi', modelId: 'doubao-seedance-2-5-260628', modelKey: 'kuaizi::doubao-seedance-2-5-260628', name: 'Seedance 2.5', type: 'video' },
        { provider: 'ailink', modelId: 'seedance_v2.5_full', modelKey: 'ailink::seedance_v2.5_full', name: 'Seedance 2.5 Full', type: 'video' },
        { provider: 'ailink', modelId: 'vig-S2.5-480-秒', modelKey: 'ailink::vig-S2.5-480-秒', name: 'vig', type: 'video' },
      ],
      defaultModels: {},
      businessModels: [
        { key: 'nori::norivideo2.5', name: 'LanMiaoTV 2.5', description: '', type: 'video', tier: 'pro' },
        { key: 'nori::seedance2.0', name: 'Seedance 2.5 Full', description: '', type: 'video', tier: 'pro' },
        { key: 'nori::seedance2.0-fast', name: 'vig-S2.5-480', description: '', type: 'video', tier: 'standard' },
      ],
      modelRouting: {
        'nori::norivideo2.5': 'kuaizi::doubao-seedance-2-5-260628',
        'nori::seedance2.0': 'ailink::seedance_v2.5_full',
        'nori::seedance2.0-fast': 'ailink::vig-S2.5-480-秒',
      },
      storage,
    })
    const { GET } = await import('@/app/api/frameos/generation-config/route')
    const response = await GET(buildMockRequest({ path: '/api/frameos/generation-config', method: 'GET' }), { params: Promise.resolve({}) })
    const body = await response.json() as { videoModels: Array<Record<string, unknown>> }
    expect(body.videoModels.map((model) => [model.modelKey, model.name])).toEqual([
      ['kuaizi::doubao-seedance-2-5-260628', 'Kuaizi · doubao-seedance-2-5-260628'],
      ['ailink::seedance_v2.5_full', 'ailink · seedance_v2.5_full'],
      ['ailink::vig-S2.5-480-秒', 'ailink · vig-S2.5-480-秒'],
    ])
  })
})
