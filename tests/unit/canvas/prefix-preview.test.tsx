// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PrefixPreview } from '@/features/canvas/components/StudioEditorTools'
import { videoTextPlan, composeVideoText } from '@/features/canvas/video-text'
import { compileWorkflowVideoPrompt } from '@/lib/novel-promotion/seedance-prompt-assets'
import { buildBopbopVideoRequest } from '@/lib/providers/bopbop/video'

vi.mock('@/lib/api-config', () => ({}))
vi.mock('@/lib/media/outbound-image', () => ({
  normalizeReferenceImagesForGeneration: async (urls: string[]) => urls,
}))

it('shows an editable draft requirement separately and opens the payload preview', () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const inspect = vi.fn()
  const show = (value: string, hasBody: boolean) =>
    act(() => {
      root.render(<PrefixPreview value={value} hasBody={hasBody} inspect={inspect} />)
    })
  show('  镜头平移  ', false)
  expect(host.textContent).toContain('待填正文')
  show('镜头平移', true)
  expect(host.textContent).toContain('统一前置已启用')
  expect(host.querySelector('span')?.textContent).toBe('镜头平移')
  host.querySelector('button')!.click()
  expect(inspect).toHaveBeenCalledOnce()
  show('  ', true)
  expect(host.childElementCount).toBe(0)
  act(() => root.unmount())
})

it.each(['镜头平移', '多行\n镜头平移', '长'.repeat(2000), ''])(
  'preserves prefix order and uniqueness through Seedance request assembly %#',
  async (prefix) => {
    const style = '水彩'
    const draft = '小船驶入港口'
    const plan = videoTextPlan(draft, [], prefix, style)
    expect(plan.prompt).toBe(draft)
    const full = composeVideoText(plan.prompt, prefix, style)
    expect(plan.preview).toBe(full)
    expect(composeVideoText(full, prefix, style)).toBe(full)
    const { prompt } = compileWorkflowVideoPrompt(full, [], { mediaReferences: false })
    const { body } = await buildBopbopVideoRequest({
      userId: 'test',
      imageUrl: '',
      prompt,
      options: { provider: 'bopbop', modelId: 'seedance2.5', duration: 5, resolution: '720p', aspectRatio: '16:9' },
    })
    const leading = prefix ? `[视频统一前置提示词]\n${prefix}\n[/视频统一前置提示词]\n\n` : ''
    expect(body.prompt).toBe(`${leading}${draft}\n\n[画布全局风格]\n${style}\n[/画布全局风格]`)
  },
)
