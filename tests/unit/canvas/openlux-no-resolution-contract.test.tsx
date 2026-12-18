// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CanvasGenerator } from '@/features/canvas/components/CanvasGenerator'
import { variant } from '@/features/canvas/branch-inputs'
import type { CanvasFlowNode } from '@/features/canvas/editor-types'
import type { CanvasGenerateRequest, CanvasGenerationModelOption } from '@/features/canvas/generation/generate-request-core'
import { FosToolbox } from '@/components/frameos/views/FosToolbox'
import {
  modelDeclaresNoImageResolution,
  normalizeImageDraftForModel,
} from '@/components/batch-workflow/model-config-normalize'

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'subaccount-1', role: 'user', permissions: ['assetWrite', 'canvasWrite'] } },
    status: 'authenticated',
  }),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/zh/toolbox',
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/i18n/navigation', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/toolbox',
}))

vi.mock('@/components/frameos/views/FosMaterialLibrary', () => ({
  FosMaterialLibrary: () => <div data-testid="fos-material-library" />,
}))

vi.mock('@/hooks/common/useAccountBalance', () => ({
  useAccountBalance: () => ({ generationAllowed: true, generationDisabledReason: null }),
}))

vi.mock('@/components/frameos/materials/MentionPromptEditor', () => ({
  MentionPromptEditor: ({
    value,
    onChange,
    placeholder,
  }: {
    value: string
    onChange: (value: string) => void
    placeholder?: string
  }) => (
    <textarea
      aria-label="节点提示词"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
    />
  ),
}))

vi.mock('@/components/ui/viewport-popover', () => ({
  ViewportPopover: ({ children, ...rest }: { children: React.ReactNode; [key: string]: unknown }) => (
    <div data-testid="viewport-popover" aria-label={String(rest['aria-label'] || '')}>
      {children}
    </div>
  ),
}))

vi.mock('@/components/frameos/works/ProjectDownloadDirectory', () => ({
  ProjectDownloadDirectory: () => null,
}))

const generationConfigFixture = {
  textModels: [],
  videoModels: [],
  audioModels: [],
  model3dModels: [],
  imageModels: [
    {
      modelKey: 'huimengi::nb-2.1',
      name: 'Nano Banana 2',
      provider: 'huimengi',
      available: true,
      configured: true,
      supportsInpaint: false,
      options: {
        resolution: ['1K', '2K', '4K'],
        aspectRatio: ['16:9', '9:16', '21:9', '4:3', '3:4', '1:1'],
      },
      inputSchema: { requiredFields: ['prompt'], image: { min: 0, max: 4 }, video: { min: 0, max: 0 }, audio: { min: 0, max: 0 } },
    },
    {
      // Simulates production team::m_lhzc1ff0 -> openlux::gpt-image-2.5-flare (runtimeModelKey redacted)
      modelKey: 'team::m_lhzc1ff0',
      name: 'gpt-image-2.5-flare',
      provider: 'team',
      runtimeModelKey: null,
      available: true,
      configured: true,
      supportsInpaint: true,
      options: {
        resolution: [],
      },
      inputSchema: { requiredFields: ['prompt'], image: { min: 0, max: 16 }, video: { min: 0, max: 0 }, audio: { min: 0, max: 0 } },
    },
    {
      modelKey: 'openlux::gpt-image-2.5-flare',
      name: 'OpenLux GPT Image 2.5 Flare',
      provider: 'openlux',
      runtimeModelKey: 'openlux::gpt-image-2.5-flare',
      available: true,
      configured: true,
      supportsInpaint: true,
      options: {
        resolution: [],
      },
      inputSchema: { requiredFields: ['prompt'], image: { min: 0, max: 16 }, video: { min: 0, max: 0 }, audio: { min: 0, max: 0 } },
    },
    {
      // Simulates production team::m_e5u5o0x9 -> bopbop::gpt-image-2.5 (1K-only, no 21:9, runtimeModelKey redacted)
      modelKey: 'team::m_e5u5o0x9',
      name: 'gpt-image-2.5-1k',
      provider: 'team',
      runtimeModelKey: null,
      available: true,
      configured: true,
      supportsInpaint: false,
      options: {
        resolution: ['1K'],
        aspectRatio: ['1:1', '3:2', '2:3', '16:9', '9:16', '4:3', '3:4'],
      },
      inputSchema: { requiredFields: ['prompt'], image: { min: 0, max: 5 }, video: { min: 0, max: 0 }, audio: { min: 0, max: 0 } },
    },
  ],
  defaults: {
    textModel: null,
    imageModel: 'huimengi::nb-2.1',
    editModel: 'team::m_lhzc1ff0',
    storyboardModel: 'huimengi::nb-2.1',
    videoModel: null,
    audioModel: null,
    model3dModel: null,
    aspectRatio: '9:16',
    resolution: '2K',
  },
}

describe('OpenLux no-resolution UI contract across CanvasGenerator, multi-model variant, and FosToolbox', () => {
  let root: Root
  let container: HTMLDivElement
  let quoteUrls: string[]
  let toolboxRequests: Array<Record<string, unknown>>

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    if (typeof HTMLDialogElement !== 'undefined') {
      HTMLDialogElement.prototype.showModal = function showModal() {
        this.setAttribute('open', '')
      }
      HTMLDialogElement.prototype.close = function close() {
        this.removeAttribute('open')
      }
    }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    quoteUrls = []
    toolboxRequests = []

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/frameos/generation-config')) {
        return new Response(JSON.stringify(generationConfigFixture), { status: 200 })
      }
      if (url.includes('/api/frameos/generation-quote')) {
        quoteUrls.push(url)
        return new Response(JSON.stringify({ success: true, points: 21.85, costCny: 0.2185 }), { status: 200 })
      }
      if (url.includes('/api/asset-hub/voices')) {
        return new Response(JSON.stringify({ voices: [] }), { status: 200 })
      }
      if (url.includes('/api/frameos/works')) {
        return new Response(JSON.stringify({
          works: [{
            id: 'work-1',
            name: '作品一',
            projects: [{ id: 'project-1', name: '第一集' }],
          }],
        }), { status: 200 })
      }
      if (url.includes('/api/projects')) {
        return new Response(JSON.stringify({
          projects: [{ id: 'project-1', name: '第一集', workId: 'work-1' }],
          pagination: { totalPages: 1 },
        }), { status: 200 })
      }
      if (url.includes('/api/frameos/toolbox/assets')) {
        return new Response(JSON.stringify({ assets: [], pagination: { nextCursor: null, total: 0 } }), { status: 200 })
      }
      if (url.includes('/api/frameos/toolbox/generate')) {
        toolboxRequests.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>)
        return new Response(JSON.stringify({ success: true, tasks: [{ taskId: 'tb-task-1', assetId: 'tb-asset-1' }] }), { status: 200 })
      }
      throw new Error(`Unexpected fetch in test: ${url}`)
    }))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    document.querySelectorAll('dialog.canvas-editor-manager').forEach((dialog) => dialog.remove())
    if (typeof window.localStorage?.clear === 'function') window.localStorage.clear()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('switches from a 2K model to team-mapped gpt-image-2.5-flare: hides resolution UI, renders "9:16 · 高 · 1张", omits resolution from quote/preview/submit, and clamps 1K-only models', async () => {
    const onGenerate = vi.fn(async () => undefined)
    const onDraftChange = vi.fn()
    const imageNode: CanvasFlowNode = {
      id: 'img-node-1',
      type: 'image',
      position: { x: 0, y: 0 },
      data: {
        title: '分镜图 1',
        prompt: '少女站在霓虹天桥回眸',
        generation: {
          modelKey: 'huimengi::nb-2.1',
          aspectRatio: '9:16',
          resolution: '2K',
          quality: 'high',
          count: 1,
        },
      },
    }

    await act(async () => {
      root.render(
        <CanvasGenerator
          projectId="project-1"
          canvasId="canvas-1"
          node={imageNode}
          incomingNodes={[]}
          referenceNodes={[]}
          onDraftChange={onDraftChange}
          onGenerate={onGenerate}
          onReplace={vi.fn()}
          onClose={vi.fn()}
          onFocus={vi.fn()}
          onSelectLibraryMaterial={vi.fn(() => null)}
          panelWidth={480}
          onPanelWidthChange={vi.fn()}
        />,
      )
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    const parameterButton = container.querySelector('button[aria-label="生成参数"]') as HTMLButtonElement
    expect(parameterButton.textContent).toContain('9:16 · 2K · 高 · 1张')

    // Open model dropdown and switch to team::m_lhzc1ff0 (gpt-image-2.5-flare -> openlux)
    const modelTrigger = container.querySelector('button[aria-label="选择生成模型"]') as HTMLButtonElement
    await act(async () => {
      modelTrigger.click()
    })
    const flareOption = Array.from(container.querySelectorAll('button[role="menuitemradio"]'))
      .find((btn) => btn.textContent?.includes('gpt-image-2.5-flare')) as HTMLButtonElement
    expect(flareOption).toBeTruthy()
    await act(async () => {
      flareOption.click()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    // 1. Bottom capsule MUST NOT contain 2K
    expect(parameterButton.textContent).toContain('9:16 · 高 · 1张')
    expect(parameterButton.textContent).not.toContain('2K')

    // 2. Quote request for team::m_lhzc1ff0 MUST NOT include resolution=
    const flareQuoteUrl = quoteUrls.find((url) => url.includes('m_lhzc1ff0'))
    expect(flareQuoteUrl).toBeTruthy()
    expect(flareQuoteUrl).not.toContain('resolution=')
    expect(container.querySelector('.nori-canvas-generator-quote')?.textContent).toContain('21.85')

    // 3. Open parameter popover: resolution selector MUST be hidden while ratio/count/quality remain
    await act(async () => {
      parameterButton.click()
    })
    expect(container.querySelector('#nori-canvas-parameter-resolution-label')).toBeNull()
    expect(container.querySelector('#nori-canvas-parameter-aspect-label')).not.toBeNull()
    expect(container.querySelector('#nori-canvas-parameter-quality-label')).not.toBeNull()

    // 4. Open "查看传参" dialog: payload preview MUST show "9:16" without "2K"
    const inspectButton = Array.from(container.querySelectorAll('button'))
      .find((btn) => btn.textContent?.includes('查看传参')) as HTMLButtonElement
    await act(async () => {
      inspectButton.click()
    })
    const payloadDialog = document.querySelector('dialog.canvas-editor-manager')
    expect(payloadDialog?.textContent).toContain('9:16')
    expect(payloadDialog?.textContent).not.toContain('2K')

    // 5. Submit generation: request.resolution MUST be '' (omitted by CanvasGraph)
    const submitButton = container.querySelector('button.nori-canvas-generate-button') as HTMLButtonElement
    await act(async () => {
      submitButton.click()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(onGenerate).toHaveBeenCalledTimes(1)
    expect(onGenerate).toHaveBeenCalledWith(expect.objectContaining({
      modelKey: 'team::m_lhzc1ff0',
      aspectRatio: '9:16',
      resolution: '',
      quality: 'high',
      count: 1,
    }))

    // 6. Switch to team::m_e5u5o0x9 (1K-only bopbop::gpt-image-2.5): capsule clamps to 1K
    await act(async () => {
      modelTrigger.click()
    })
    const bopbop1kOption = Array.from(container.querySelectorAll('button[role="menuitemradio"]'))
      .find((btn) => btn.textContent?.includes('gpt-image-2.5-1k')) as HTMLButtonElement
    await act(async () => {
      bopbop1kOption.click()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(parameterButton.textContent).toContain('9:16 · 1K · 高 · 1张')
  })

  it('hydrates a legacy saved node carrying resolution="2K" on openlux::gpt-image-2.5-flare without showing or submitting 2K', async () => {
    const onGenerate = vi.fn(async () => undefined)
    const onDraftChange = vi.fn()
    const legacySavedOpenLuxNode: CanvasFlowNode = {
      id: 'legacy-openlux-node',
      type: 'image',
      position: { x: 0, y: 0 },
      data: {
        title: '历史草稿节点',
        prompt: '古风庭院灯火',
        generation: {
          modelKey: 'openlux::gpt-image-2.5-flare',
          aspectRatio: '9:16',
          resolution: '2K',
          quality: 'high',
          count: 1,
        },
      },
    }

    await act(async () => {
      root.render(
        <CanvasGenerator
          projectId="project-1"
          canvasId="canvas-1"
          node={legacySavedOpenLuxNode}
          incomingNodes={[]}
          referenceNodes={[]}
          onDraftChange={onDraftChange}
          onGenerate={onGenerate}
          onReplace={vi.fn()}
          onClose={vi.fn()}
          onFocus={vi.fn()}
          onSelectLibraryMaterial={vi.fn(() => null)}
          panelWidth={480}
          onPanelWidthChange={vi.fn()}
        />,
      )
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    // Passive mount must not dirty autosave before user edits
    expect(onDraftChange).not.toHaveBeenCalled()
    const parameterButton = container.querySelector('button[aria-label="生成参数"]') as HTMLButtonElement
    expect(parameterButton.textContent).toContain('9:16 · 1152×2048 · 高 · 1张')
    expect(parameterButton.textContent).not.toContain('2K')

    const submitButton = container.querySelector('button.nori-canvas-generate-button') as HTMLButtonElement
    await act(async () => {
      submitButton.click()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(onGenerate).toHaveBeenCalledWith(expect.objectContaining({
      modelKey: 'openlux::gpt-image-2.5-flare',
      aspectRatio: '9:16',
      resolution: '',
      quality: 'high',
    }))
  })

  it('strips and restores resolution cleanly across multi-model variant() comparisons and batch-workflow draft normalizers', () => {
    const baseReq: CanvasGenerateRequest = {
      nodeId: 'n-1',
      type: 'image',
      prompt: '对比测试',
      modelKey: 'huimengi::nb-2.1',
      modelLabel: 'Nano Banana 2',
      referenceNodeIds: [],
      inputMode: 'text',
      aspectRatio: '21:9',
      resolution: '2K',
      quality: 'high',
      duration: 5,
      generateAudio: false,
      count: 1,
      storyboard: false,
      audioMode: 'tts',
      audioVoice: '',
      audioGenre: '',
      audioSfxKind: '',
    }
    const openluxModel = generationConfigFixture.imageModels[1] as unknown as CanvasGenerationModelOption
    const huimengiModel = generationConfigFixture.imageModels[0] as unknown as CanvasGenerationModelOption
    const bopbop1kModel = generationConfigFixture.imageModels[3] as unknown as CanvasGenerationModelOption

    const openluxVariant = variant(baseReq, openluxModel)
    expect(openluxVariant.resolution).toBe('')
    expect(openluxVariant.aspectRatio).toBe('21:9')

    // Round-trip from OpenLux ('') back to a tiered model restores '2K'
    const backToTiered = variant(openluxVariant, huimengiModel)
    expect(backToTiered.resolution).toBe('2K')

    // Variant to 1K-only model without 21:9 clamps both resolution and aspectRatio
    const bopbopVariant = variant(baseReq, bopbop1kModel)
    expect(bopbopVariant.resolution).toBe('1K')
    expect(bopbopVariant.aspectRatio).toBe('1:1')

    expect(modelDeclaresNoImageResolution({ modelKey: 'team::m_lhzc1ff0', options: { resolution: [] } })).toBe(true)
    expect(modelDeclaresNoImageResolution({ modelKey: 'openlux::gpt-image-2.5-flare' })).toBe(true)
    expect(modelDeclaresNoImageResolution({ modelKey: 'team::m_e5u5o0x9', options: { resolution: ['1K'] } })).toBe(false)

    expect(normalizeImageDraftForModel(
      { imageAspectRatio: '9:16', imageResolution: '2K', imageQuality: 'high' },
      { aspectRatioOptions: ['16:9', '9:16'], resolutionOptions: [], qualityOptions: ['low', 'medium', 'high'], supportsResolution: false },
    )).toEqual({
      imageAspectRatio: '9:16',
      imageResolution: 'auto',
      imageQuality: 'high',
    })
  })

  it('hides 图片分辨率 in FosToolbox and omits options.resolution when submitting OpenLux image generation', async () => {
    await act(async () => {
      root.render(<FosToolbox initialTab="image" />)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    // Initially on huimengi::nb-2.1 -> 图片分辨率 is visible
    expect(container.textContent).toContain('图片分辨率')

    // Switch model select to team::m_lhzc1ff0 (gpt-image-2.5-flare)
    const selects = Array.from(container.querySelectorAll('select'))
    const modelSelect = selects.find((sel) =>
      Array.from(sel.options).some((opt) => opt.value === 'team::m_lhzc1ff0'),
    ) as HTMLSelectElement
    expect(modelSelect).toBeTruthy()

    await act(async () => {
      modelSelect.value = 'team::m_lhzc1ff0'
      modelSelect.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    // 图片分辨率 MUST now be hidden
    expect(container.textContent).not.toContain('图片分辨率')

    // Fill title and prompt, then submit
    const titleInput = container.querySelector('input.fos-input') as HTMLInputElement
    const promptTextarea = container.querySelector('textarea[aria-label="节点提示词"]') as HTMLTextAreaElement
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    const textareaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!

    await act(async () => {
      inputSetter.call(titleInput, '工具箱无分辨率测试')
      titleInput.dispatchEvent(new Event('input', { bubbles: true }))
      textareaSetter.call(promptTextarea, '清晨海边灯塔')
      promptTextarea.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const generateBtn = Array.from(container.querySelectorAll('button'))
      .find((btn) => btn.textContent?.trim() === '生成图片') as HTMLButtonElement
    expect(generateBtn.disabled).toBe(false)

    await act(async () => {
      generateBtn.click()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(toolboxRequests).toHaveLength(1)
    expect(toolboxRequests[0]).toMatchObject({
      workId: 'work-1',
      projectId: 'project-1',
      type: 'image',
      modelKey: 'team::m_lhzc1ff0',
      options: {
        aspectRatio: '9:16',
        quality: 'high',
      },
    })
    expect(toolboxRequests[0]!.options).not.toHaveProperty('resolution')
  })
})
