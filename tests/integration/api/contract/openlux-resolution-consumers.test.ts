import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMockRequest } from '../../../helpers/request'
import type { PlatformServiceConfigResponse } from '@/lib/platform-services/config'
import type { TeamModelMappingsStore } from '@/lib/platform-services/team-model-mappings-contract'
import type { PlatformModelRouteEntry } from '@/lib/service-config'
import { DEFAULT_WORKFLOW_MODEL_CONFIG } from '@/lib/batch-workflow/types'

const state = vi.hoisted(() => ({
  userId: 'internal-admin',
  actorId: 'internal-admin',
  workspaceOwnerId: 'internal-admin',
  routes: [
    {
      key: 'nori::nori-image',
      type: 'image',
      displayName: 'GPT Image 2.5',
      targetModelKey: 'openlux::gpt-image-2.5-flare',
      enabled: true,
      isDefault: true,
      sortOrder: 1,
    },
  ] as PlatformModelRouteEntry[],
  submitTaskCalls: [] as Array<Record<string, unknown>>,
  canvasNodes: new Map<string, { id: string; data: Record<string, unknown>; taskId: string | null }>(),
}))

const teamMappingsStore = vi.hoisted((): TeamModelMappingsStore => ({
  version: 1,
  workspaces: {
    'manager-openlux': {
      enabled: true,
      entries: [
        {
          aliasId: 'm_lhzc1ff0',
          type: 'image',
          displayName: 'gpt-image-2.5-flare',
          targetModelKey: 'openlux::gpt-image-2.5-flare',
          enabled: true,
          sortOrder: 1,
        },
        {
          aliasId: 'm_e5u5o0x9',
          type: 'image',
          displayName: 'gpt-image-2.5-bopbop-1k',
          targetModelKey: 'bopbop::gpt-image-2.5',
          enabled: true,
          sortOrder: 2,
        },
      ],
      subaccountOverrides: {},
      updatedAt: '2026-12-16T06:00:00.000Z',
      updatedBy: 'internal-admin',
    },
  },
}))

const prismaMock = vi.hoisted(() => ({
  project: {
    findMany: vi.fn(async () => [{ id: 'project-1', name: 'Project 1', workId: 'work-1' }]),
  },
  user: {
    findMany: vi.fn(async () => [{ id: state.workspaceOwnerId }, { id: state.actorId }]),
  },
  userPreference: {
    findUnique: vi.fn(async () => null),
  },
  novelPromotionProject: {
    findUnique: vi.fn(async () => null),
  },
  canvasNode: {
    findFirst: vi.fn(async ({ where }: { where: { id?: string; taskId?: string | null } }) => {
      const found = where.id ? state.canvasNodes.get(where.id) : null
      if (!found) return null
      if ('taskId' in where && found.taskId !== where.taskId) return null
      return { id: found.id, data: found.data, taskId: found.taskId }
    }),
    findMany: vi.fn(async () => Array.from(state.canvasNodes.values())),
    updateMany: vi.fn(async ({
      where,
      data,
    }: {
      where: { id?: string; taskId?: string | null }
      data: { data?: Record<string, unknown>; taskId?: string | null }
    }) => {
      const found = where.id ? state.canvasNodes.get(where.id) : null
      if (!found) return { count: 0 }
      if ('taskId' in where && found.taskId !== where.taskId) return { count: 0 }
      if (data.data) found.data = data.data
      if (data.taskId !== undefined) found.taskId = data.taskId
      return { count: 1 }
    }),
  },
  frameosToolboxAsset: {
    create: vi.fn(async () => ({ id: 'tb-openlux-1', status: 'pending' })),
    findUnique: vi.fn(async () => null),
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
    update: vi.fn(async () => ({ id: 'tb-openlux-1' })),
    updateMany: vi.fn(async () => ({ count: 1 })),
    upsert: vi.fn(async () => ({ id: 'tb-openlux-1', status: 'pending', externalId: null })),
  },
  frameosMaterial: {
    findFirst: vi.fn(async (): Promise<Record<string, unknown> | null> => null),
    findMany: vi.fn(async (): Promise<Array<Record<string, unknown>>> => []),
  },
  opsAuditLog: {
    findFirst: vi.fn(async () => null),
  },
}))

const submitTaskMock = vi.hoisted(() =>
  vi.fn(async (input: Record<string, unknown>) => {
    state.submitTaskCalls.push(input)
    return { taskId: 'task-openlux-1', async: true as const }
  }),
)

function buildPlatformConfig(): PlatformServiceConfigResponse {
  return {
    sourceFile: 'memory://openlux-test',
    updatedAt: null,
    providers: [
      { id: 'openlux', name: 'OpenLux', baseUrl: 'https://api.openlux.ai/v1', hasApiKey: true },
      { id: 'bopbop', name: 'BopBop API', baseUrl: 'https://bopbop.tv', hasApiKey: true },
      { id: 'huimengi', name: 'HuiMengi', baseUrl: 'https://api.huimengi.example', hasApiKey: true },
    ],
    models: [
      {
        modelKey: 'openlux::gpt-image-2.5-flare',
        name: 'gpt-image-2.5-flare',
        type: 'image',
        provider: 'openlux',
        modelId: 'gpt-image-2.5-flare',
      },
      {
        modelKey: 'openlux::gpt-image-2.6-sunburst-c',
        name: 'gpt-image-2.6-sunburst-c',
        type: 'image',
        provider: 'openlux',
        modelId: 'gpt-image-2.6-sunburst-c',
      },
      {
        modelKey: 'bopbop::gpt-image-2.5',
        name: 'bopbop-gpt-image-2.5',
        type: 'image',
        provider: 'bopbop',
        modelId: 'gpt-image-2.5',
      },
      {
        modelKey: 'huimengi::nb-2.1',
        name: 'Nano Banana 2',
        type: 'image',
        provider: 'huimengi',
        modelId: 'nb-2.1',
      },
    ],
    defaultModels: {
      analysisModel: '',
      characterModel: 'openlux::gpt-image-2.5-flare',
      locationModel: 'openlux::gpt-image-2.5-flare',
      storyboardModel: 'openlux::gpt-image-2.5-flare',
      editModel: 'openlux::gpt-image-2.5-flare',
      videoModel: '',
      audioModel: '',
      lipSyncModel: '',
    },
    catalogRoutes: state.routes,
    customerRouteOverrides: {},
    businessModels: [],
    modelRouting: {} as PlatformServiceConfigResponse['modelRouting'],
    modelEnabled: {
      'openlux::gpt-image-2.5-flare': true,
      'openlux::gpt-image-2.6-sunburst-c': true,
      'bopbop::gpt-image-2.5': true,
      'huimengi::nb-2.1': true,
    },
    internalModelViewUserIds: ['internal-admin', 'manager-openlux'],
    customerVisibleModels: {},
    customerModelOverrides: {},
    customerModelRoutingOverrides: {},
    teamModelMappings: teamMappingsStore.workspaces,
    agentModels: {},
    canvasAgentModelCatalog: { defaultModelKey: '', models: [] },
    storage: {
      type: 'tos',
      endpoint: '',
      publicEndpoint: '',
      cdnDomain: '',
      cdnAuthType: 'none',
      region: 'cn-beijing',
      bucket: '',
      forcePathStyle: false,
      hasAccessKey: false,
      hasSecretKey: false,
      hasCdnAuthKey: false,
    },
  }
}

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/platform-services/team-model-mappings-store', () => ({
  readTeamModelMappingsStore: vi.fn(() => teamMappingsStore),
}))
vi.mock('@/lib/service-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/service-config')>()
  return {
    ...actual,
    getServiceLlmConfig: vi.fn(() => ({
      catalogRoutes: state.routes,
      customerRouteOverrides: {},
      modelRouting: {},
    })),
  }
})
vi.mock('@/lib/api-auth', () => ({
  isErrorResponse: (value: unknown) => value instanceof Response,
  requireUserAuth: vi.fn(async () => ({
    session: {
      user: {
        id: state.userId,
        actorId: state.actorId,
        workspaceOwnerId: state.workspaceOwnerId,
        name: 'Tester',
        role: state.userId === 'internal-admin' ? 'admin' : 'user',
      },
    },
  })),
  requireProjectAuthLight: vi.fn(async (projectId: string) => ({
    session: {
      user: {
        id: state.userId,
        actorId: state.actorId,
        workspaceOwnerId: state.workspaceOwnerId,
        name: 'Tester',
        role: state.userId === 'internal-admin' ? 'admin' : 'user',
      },
    },
    project: { id: projectId, userId: state.workspaceOwnerId },
  })),
}))
vi.mock('@/lib/canvas/access', () => ({
  requireCanvasInProject: vi.fn(async (canvasId: string, projectId: string) => ({ id: canvasId, projectId })),
}))
vi.mock('@/lib/frameos/project-asset-scope', () => ({
  resolveCanvasAssetProjectIds: vi.fn(async () => ['project-1']),
  resolveProjectAssetScope: vi.fn(async () => ({ projectIds: ['project-1'] })),
}))
vi.mock('@/lib/platform-services/config', () => ({
  getPlatformServiceConfigResponse: vi.fn(() => buildPlatformConfig()),
}))
vi.mock('@/lib/platform-services/health', () => ({
  getLatestServiceHealth: vi.fn(async () => []),
}))
vi.mock('@/lib/api-config', () => ({
  resolveModelSelection: vi.fn(async (_userId: string, modelKey: string) => {
    if (modelKey === 'team::m_lhzc1ff0' || modelKey === 'nori::nori-image') {
      return { modelKey: 'openlux::gpt-image-2.5-flare', provider: 'openlux', modelId: 'gpt-image-2.5-flare' }
    }
    if (modelKey === 'team::m_e5u5o0x9') {
      return { modelKey: 'bopbop::gpt-image-2.5', provider: 'bopbop', modelId: 'gpt-image-2.5' }
    }
    const [provider = 'openlux', modelId = modelKey] = modelKey.split('::')
    return { modelKey, provider, modelId }
  }),
}))
vi.mock('@/lib/billing/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/billing/service')>()
  return {
    ...actual,
    resolveActiveMembershipDiscountRate: vi.fn(async () => 1),
  }
})
vi.mock('@/lib/task/submitter', () => ({
  submitTask: submitTaskMock,
}))
vi.mock('@/lib/task/service', () => ({
  cancelTask: vi.fn(async () => undefined),
}))
vi.mock('@/lib/frameos/reference-media-duration', () => ({
  ensureFrameosReferenceMediaDurations: vi.fn(async <T>(rows: T[]) => rows),
}))
vi.mock('@/lib/audio/provider', () => ({
  resolveAudioGenerationAvailability: vi.fn(async () => ({ available: false, modes: [] })),
}))
vi.mock('@/lib/model3d/frameos-3d-provider', () => ({
  FRAMEOS_3D_MODEL_KEY: 'tencent::hunyuan-3d',
  getFrameos3DModelAvailability: vi.fn(() => ({
    modelKey: 'tencent::hunyuan-3d',
    name: '3D',
    available: false,
    unavailableReason: 'not configured',
  })),
  normalizeFrameos3DPose: vi.fn(() => 'none'),
  normalizeFrameos3DTopology: vi.fn(() => 'standard'),
}))
vi.mock('@/lib/volcengine/video-understanding', () => ({
  getArkVideoUnderstandingConfig: vi.fn(() => ({ configured: false, model: '' })),
}))
vi.mock('@/components/ui/viewport-popover', () => ({
  ViewportPopover: ({ children }: { children: React.ReactNode }) => (
    React.createElement('div', { 'data-testid': 'popover' }, children)
  ),
}))

import { GET as getGenerationConfig } from '@/app/api/frameos/generation-config/route'
import { GET as getGenerationQuote } from '@/app/api/frameos/generation-quote/route'
import { POST as postCanvasGenerate } from '@/app/api/projects/[projectId]/canvas/[canvasId]/generate/route'
import { POST as postToolboxGenerate } from '@/app/api/frameos/toolbox/generate/route'
import { ModelConfigPopover } from '@/components/batch-workflow/ModelConfigPopover'
import { resolveImageGenerationOptionsForCapabilities } from '@/lib/batch-workflow/executor'
import { estimateImageCostCny } from '@/lib/batch-workflow/cost-estimate'
import { calcImage } from '@/lib/billing/cost'
import { resolveModelCapabilityGenerationOptions } from '@/lib/config-service'
import { getCapabilityOptionFields, resolveBuiltinCapabilitiesByModelKey } from '@/lib/model-capabilities/lookup'

describe('OpenLux resolution-less model contract across config, canvas, toolbox, workflow, and billing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.userId = 'internal-admin'
    state.actorId = 'internal-admin'
    state.workspaceOwnerId = 'internal-admin'
    state.submitTaskCalls = []
    state.canvasNodes = new Map([
      [
        'node-1',
        {
          id: 'node-1',
          taskId: null,
          data: {
            title: '画布图像节点',
            generation: {
              modelKey: 'huimengi::nb-2.1',
              aspectRatio: '9:16',
              resolution: '2K',
              quality: 'high',
            },
            history: [],
          },
        },
      ],
    ])
  })

  it('publishes explicit options.resolution: [] for direct, nori::*, and team::* OpenLux models even when runtimeModelKey is redacted', async () => {
    // 1. Internal admin viewer (direct openlux::gpt-image-2.5-flare)
    const adminRes = await getGenerationConfig(
      buildMockRequest({ method: 'GET', path: '/api/frameos/generation-config' }),
      { params: Promise.resolve({}) },
    )
    expect(adminRes.status).toBe(200)
    const adminBody = await adminRes.json() as { imageModels: Array<Record<string, unknown>> }
    const directOpenLux = adminBody.imageModels.find((m) => m.modelKey === 'openlux::gpt-image-2.5-flare')
    expect(directOpenLux).toMatchObject({
      modelKey: 'openlux::gpt-image-2.5-flare',
      supportsInpaint: true,
      options: {
        resolution: [],
      },
    })

    // 2. Customer viewer (nori::nori-image routed to openlux::gpt-image-2.5-flare, runtimeModelKey redacted)
    state.userId = 'customer-1'
    state.actorId = 'customer-1'
    state.workspaceOwnerId = 'customer-1'
    const customerRes = await getGenerationConfig(
      buildMockRequest({ method: 'GET', path: '/api/frameos/generation-config' }),
      { params: Promise.resolve({}) },
    )
    expect(customerRes.status).toBe(200)
    const customerBody = await customerRes.json() as { imageModels: Array<Record<string, unknown>> }
    const customerNoriImage = customerBody.imageModels.find((m) => m.modelKey === 'nori::nori-image')
    expect(customerNoriImage?.runtimeModelKey).toBeUndefined()
    expect(customerNoriImage).toMatchObject({
      modelKey: 'nori::nori-image',
      supportsInpaint: true,
      options: {
        resolution: [],
      },
    })

    // 3. Team sub-account viewer (team::m_lhzc1ff0 -> openlux::gpt-image-2.5-flare, team::m_e5u5o0x9 -> bopbop::gpt-image-2.5)
    state.userId = 'manager-openlux'
    state.actorId = 'subaccount-1'
    state.workspaceOwnerId = 'manager-openlux'
    const subaccountRes = await getGenerationConfig(
      buildMockRequest({ method: 'GET', path: '/api/frameos/generation-config' }),
      { params: Promise.resolve({}) },
    )
    expect(subaccountRes.status).toBe(200)
    const subaccountBody = await subaccountRes.json() as { imageModels: Array<Record<string, unknown>> }
    const teamOpenLux = subaccountBody.imageModels.find((m) => m.modelKey === 'team::m_lhzc1ff0')
    expect(teamOpenLux?.runtimeModelKey).toBeUndefined()
    expect(teamOpenLux).toMatchObject({
      modelKey: 'team::m_lhzc1ff0',
      name: 'gpt-image-2.5-flare',
      supportsInpaint: true,
      options: {
        resolution: [],
      },
    })

    const teamBopbop1k = subaccountBody.imageModels.find((m) => m.modelKey === 'team::m_e5u5o0x9')
    expect(teamBopbop1k?.runtimeModelKey).toBeUndefined()
    expect(teamBopbop1k).toMatchObject({
      modelKey: 'team::m_e5u5o0x9',
      supportsInpaint: false,
      options: {
        resolution: ['1K'],
        aspectRatio: ['1:1', '3:2', '2:3', '16:9', '9:16', '4:3', '3:4'],
      },
    })
  })

  it('prunes stale DB capabilityDefaults for OpenLux while keeping explicit invalid runtime resolution strict', () => {
    const caps = resolveBuiltinCapabilitiesByModelKey('image', 'openlux::gpt-image-2.5-flare')
    expect(caps?.image?.resolutionOptions).toBeUndefined()
    expect(getCapabilityOptionFields('image', caps)).not.toHaveProperty('resolution')

    expect(resolveModelCapabilityGenerationOptions({
      modelType: 'image',
      modelKey: 'openlux::gpt-image-2.5-flare',
      capabilityDefaults: {
        'openlux::gpt-image-2.5-flare': { resolution: '2K' },
      },
      capabilityOverrides: {
        'openlux::gpt-image-2.5-flare': { resolution: 'auto' },
      },
    })).toEqual({})

    expect(() => resolveModelCapabilityGenerationOptions({
      modelType: 'image',
      modelKey: 'openlux::gpt-image-2.5-flare',
      runtimeSelections: { resolution: '2K' },
    })).toThrow(/CAPABILITY_FIELD_INVALID/)
  })

  it('submits Canvas image generation on OpenLux (direct & team::*) without options.resolution and clears stale node.data.generation.resolution', async () => {
    // Direct openlux::gpt-image-2.5-flare even when stale resolution: '2K' was left in draft payload
    const canvasRes = await postCanvasGenerate(
      buildMockRequest({
        method: 'POST',
        path: '/api/projects/project-1/canvas/canvas-1/generate',
        body: {
          projectId: 'project-1',
          canvasId: 'canvas-1',
          nodeId: 'node-1',
          type: 'image',
          title: '画布图像节点',
          prompt: '赛博雨夜街头霓虹特写',
          modelKey: 'openlux::gpt-image-2.5-flare',
          locale: 'zh',
          options: {
            aspectRatio: '9:16',
            resolution: '2K',
            quality: 'high',
          },
        },
      }),
      { params: Promise.resolve({ projectId: 'project-1', canvasId: 'canvas-1' }) },
    )
    expect(canvasRes.status).toBe(200)
    expect(submitTaskMock).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      payload: expect.objectContaining({
        imageModel: 'openlux::gpt-image-2.5-flare',
        aspectRatio: '9:16',
        quality: 'high',
      }),
    }))
    const submittedPayload = state.submitTaskCalls[0]!.payload as Record<string, unknown>
    expect(submittedPayload).not.toHaveProperty('resolution')
    expect(submittedPayload.generationOptions).toEqual({
      aspectRatio: '9:16',
      quality: 'high',
    })
    // Persisted node data must also drop the previous model's stale '2K' resolution
    const boundGeneration = state.canvasNodes.get('node-1')?.data.generation as Record<string, unknown>
    expect(boundGeneration.modelKey).toBe('openlux::gpt-image-2.5-flare')
    expect(boundGeneration.aspectRatio).toBe('9:16')
    expect(boundGeneration.quality).toBe('high')
    expect(boundGeneration).not.toHaveProperty('resolution')

    // Team sub-account invoking team::m_lhzc1ff0 -> openlux::gpt-image-2.5-flare without resolution
    state.userId = 'manager-openlux'
    state.actorId = 'subaccount-1'
    state.workspaceOwnerId = 'manager-openlux'
    state.canvasNodes.get('node-1')!.taskId = null
    const teamCanvasRes = await postCanvasGenerate(
      buildMockRequest({
        method: 'POST',
        path: '/api/projects/project-1/canvas/canvas-1/generate',
        body: {
          projectId: 'project-1',
          canvasId: 'canvas-1',
          nodeId: 'node-1',
          type: 'image',
          title: '团队图像节点',
          prompt: '清晨森林薄雾逆光',
          modelKey: 'team::m_lhzc1ff0',
          locale: 'zh',
          options: {
            aspectRatio: '9:16',
            quality: 'high',
          },
        },
      }),
      { params: Promise.resolve({ projectId: 'project-1', canvasId: 'canvas-1' }) },
    )
    expect(teamCanvasRes.status).toBe(200)
    const teamPayload = state.submitTaskCalls[1]!.payload as Record<string, unknown>
    expect(teamPayload).not.toHaveProperty('resolution')
  })

  it('accepts resolution-less Toolbox OpenLux requests while rejecting explicit invalid non-canvas options.resolution=2K', async () => {
    const okRes = await postToolboxGenerate(
      buildMockRequest({
        method: 'POST',
        path: '/api/frameos/toolbox/generate',
        body: {
          workId: 'work-1',
          projectId: 'project-1',
          type: 'image',
          title: '工具箱概念图',
          prompt: '水墨山水远景',
          modelKey: 'openlux::gpt-image-2.5-flare',
          locale: 'zh',
          options: {
            aspectRatio: '9:16',
            quality: 'high',
          },
        },
      }),
      { params: Promise.resolve({}) },
    )
    expect(okRes.status).toBe(200)
    expect(state.submitTaskCalls[0]?.payload).not.toHaveProperty('resolution')

    const badRes = await postToolboxGenerate(
      buildMockRequest({
        method: 'POST',
        path: '/api/frameos/toolbox/generate',
        body: {
          workId: 'work-1',
          projectId: 'project-1',
          type: 'image',
          title: '无效分辨率测试',
          prompt: '水墨山水远景',
          modelKey: 'openlux::gpt-image-2.5-flare',
          locale: 'zh',
          options: {
            aspectRatio: '9:16',
            resolution: '2K',
            quality: 'high',
          },
        },
      }),
      { params: Promise.resolve({}) },
    )
    expect(badRes.status).toBe(400)
    const badJson = await badRes.json() as { error?: { message?: string }; message?: string }
    expect(badJson.error?.message || badJson.message).toContain('当前模型不支持 options.resolution=2K。')
  })

  it('omits resolution from Batch Workflow S3 image options and hides resolution pills in ModelConfigPopover for OpenLux', () => {
    const openluxCaps = resolveBuiltinCapabilitiesByModelKey('image', 'openlux::gpt-image-2.5-flare')
    const s3Options = resolveImageGenerationOptionsForCapabilities({
      modelKey: 'openlux::gpt-image-2.5-flare',
      capabilities: openluxCaps,
      aspectRatio: '9:16',
      preferredResolution: '2K',
      preferredQuality: 'high',
    })
    expect(s3Options).toEqual({
      aspectRatio: '9:16',
      quality: 'high',
    })
    expect(s3Options).not.toHaveProperty('resolution')

    const anchorRef = { current: null }
    const html = renderToStaticMarkup(
      React.createElement(ModelConfigPopover, {
        open: true,
        kind: 'image',
        anchorRef,
        modelConfig: {
          ...DEFAULT_WORKFLOW_MODEL_CONFIG,
          imageModelKey: 'team::m_lhzc1ff0',
          imageAspectRatio: '9:16',
          imageResolution: '2K',
          imageQuality: 'high',
        },
        models: [
          {
            modelKey: 'team::m_lhzc1ff0',
            name: 'gpt-image-2.5-flare',
            available: true,
            configured: true,
            options: { resolution: [] },
          },
        ],
        onClose: vi.fn(),
        onApply: vi.fn(async () => undefined),
      }),
    )
    expect(html).toContain('出图宽高比')
    expect(html).not.toContain('出图清晰度')
  })

  it('preserves 100% accurate OpenLux flat pricing and quote points without resolution (direct & team::*)', async () => {
    expect(calcImage('openlux::gpt-image-2.5-flare', 1, { quality: 'high' })).toBe(0.2182)
    expect(calcImage('openlux::gpt-image-2.5-flare', 2, { quality: 'high' })).toBe(0.4364)
    expect(estimateImageCostCny('openlux::gpt-image-2.5-flare', 1, { resolution: '2K', quality: 'high' })).toBe(0.2182)
    // Clamping 2K -> 1K on 1K-only bopbop::gpt-image-2.5 also prices cleanly instead of returning null
    expect(estimateImageCostCny('bopbop::gpt-image-2.5', 1, { resolution: '2K', quality: 'high' })).not.toBeNull()

    const adminQuoteRes = await getGenerationQuote(
      buildMockRequest({
        method: 'GET',
        path: '/api/frameos/generation-quote?type=image&model=openlux%3A%3Agpt-image-2.5-flare&count=1&quality=high',
      }),
      { params: Promise.resolve({}) },
    )
    expect(adminQuoteRes.status).toBe(200)
    expect(await adminQuoteRes.json()).toMatchObject({
      success: true,
      costCny: 0.2182,
      points: 21.82,
    })

    // Team sub-account quote for team::m_lhzc1ff0 -> openlux::gpt-image-2.5-flare without resolution param
    state.userId = 'manager-openlux'
    state.actorId = 'subaccount-1'
    state.workspaceOwnerId = 'manager-openlux'
    const teamQuoteRes = await getGenerationQuote(
      buildMockRequest({
        method: 'GET',
        path: '/api/frameos/generation-quote?type=image&model=team%3A%3Am_lhzc1ff0&count=1&quality=high',
      }),
      { params: Promise.resolve({}) },
    )
    expect(teamQuoteRes.status).toBe(200)
    expect(await teamQuoteRes.json()).toMatchObject({
      success: true,
      costCny: 0.2182,
      points: 21.82,
    })
  })
})
