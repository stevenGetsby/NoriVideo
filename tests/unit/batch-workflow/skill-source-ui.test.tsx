// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { StageSkillSource } from '@/components/batch-workflow/StageSkillSource'
import { SKILL_STEPS } from '@/lib/batch-workflow/skill-source'
import { apiFetch } from '@/lib/api-fetch'
vi.mock('@/lib/api-fetch', () => ({ apiFetch: vi.fn() }))
vi.mock('@/components/ui/icons', () => ({ AppIcon: () => null }))

it.each(SKILL_STEPS)(
  'switches mode, accepts the folder input and binds only the chosen step (%s)',
  async (stage) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.createElement('div'),
      root = createRoot(host),
      onApply = vi.fn(async () => {}),
      notify = vi.fn()
    document.body.appendChild(host)
    const files = { 'SKILL.md': '测试指令', 'references/spec.md': '规范' }
    const skillPackage = {
      instructions: '测试指令',
      files,
      skillMd: '测试指令',
      frontmatter: { stage, name: 'demo' },
      dirName: 'demo',
    }
    const skill = { stage, id: 'uploaded', name: 'demo', version: 1, skillPackage }
    vi.mocked(apiFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ mode: 'create', skill, skillPackage, summary: { fileCount: 2 } })),
    )
    try {
      await act(async () =>
        root.render(
          <StageSkillSource
            stage={stage}
            current={null}
            source="skill_package"
            skills={[]}
            manage
            onApply={onApply}
            notify={notify}
          />,
        ),
      )
      await act(async () => host.querySelector('button')!.click())
      const buttons = document.querySelectorAll<HTMLButtonElement>('.wf-source-choice button')
      expect(buttons[0].getAttribute('aria-pressed')).toBe('true')
      await act(async () => buttons[1].click())
      expect(document.querySelector('[data-testid=wf-skill-pkg-dir-input]')).toBeNull()
      await act(async () => buttons[0].click())
      const input = document.querySelector<HTMLInputElement>('[data-testid=wf-skill-pkg-dir-input]')!
      const entries = Object.entries(files).map(([path, text]) =>
        Object.defineProperty(new File([text], path.split('/').at(-1)!), 'webkitRelativePath', {
          value: `外层/demo/${path}`,
        }),
      )
      Object.defineProperty(input, 'files', { value: entries })
      Object.defineProperty(input, 'value', {
        set() {
          entries.length = 0
        },
      })
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((resolve) => setTimeout(resolve, 15))
      })
      const data = vi.mocked(apiFetch).mock.calls.at(-1)?.[1]?.body as FormData
      expect(data.getAll('paths')).toEqual(['外层/demo/SKILL.md', '外层/demo/references/spec.md'])
      expect(data.get('stage')).toBe(stage)
      expect(data.get('requireStageMatch')).toBe('true')
      expect(onApply).toHaveBeenCalledWith(
        'skill_package',
        expect.objectContaining({ id: 'uploaded', stage }),
      )
    } finally {
      await act(async () => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  },
)
