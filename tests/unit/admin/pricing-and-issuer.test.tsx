// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { ConfirmHost } from '@/components/ui/ConfirmHost'
import { confirmAction, promptText } from '@/lib/ui/feedback'
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
import { EnterprisePanel } from '@/components/admin/EnterprisePanel'
import { IssuerLimits, IssuerLookup } from '@/components/admin/IssuerControls'
const api = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-fetch', () => ({ apiFetch: api }))
const host = document.createElement('div')
document.body.append(host)
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const button = (text: string) =>
  Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes(text))!
function fill(selector: string, value: string) {
  const node = host.querySelector(selector)!
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value)
  node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
}
const response = (obj: unknown) => ({ ok: true, json: async () => obj })
afterEach(() => {
  vi.restoreAllMocks()
  api.mockReset()
  vi.useRealTimers()
})
describe('admin changes', () => {
  it('publishes cost with a deliberate exception and keeps the selected account after reload', async () => {
    const root = createRoot(host)
    const rates = [
      { model: 'm', label: '测试', unit: '次', spec: '1', key: 'one', retail: 2, cost: 1 },
      { model: 'm', label: '测试', unit: '次', spec: '2', key: 'two', retail: 3, cost: null },
    ]
    const customer = { id: 'b', name: '客户乙', members: 1, version: '' }
    const data = {
      accounts: [{ ...customer, id: 'a', name: '客户甲' }, customer],
      history: [],
      templates: [],
      unavailable: [],
      rates,
      catalog: 'c',
    }
    api
      .mockResolvedValueOnce(response(data))
      .mockResolvedValueOnce(response({}))
      .mockResolvedValueOnce(
        response({
          ...data,
          history: [{ id: 'new' }],
          accounts: [
            data.accounts[0],
            {
              ...customer,
              current: { plan: { base: { mode: 'cost' }, overrides: { two: { mode: 'retail' } } }, local: {} },
            },
          ],
        }),
      )
    const native = vi.spyOn(window, 'confirm')
    await act(async () =>
      root.render(
        <>
          <EnterprisePanel initial="b" />
          <ConfirmHost />
        </>,
      ),
    )
    await act(async () => fill('select[aria-label="默认方式"]', 'cost'))
    await act(async () => fill('.ep-publish input', '测试发布'))
    expect(button('确认发布').disabled).toBe(true)
    await act(async () => button('这些规格').click())
    expect(button('确认发布').disabled).toBe(false)
    const proceed = () =>
      document.querySelector<HTMLButtonElement>('dialog.nori-confirm footer button:last-child')!.click()
    await act(async () => button('确认发布').click())
    expect(document.querySelector('dialog')?.textContent).toContain('客户乙')
    expect(api).toHaveBeenCalledTimes(1)
    await act(async () => proceed())
    expect(document.querySelector('dialog')?.textContent).toContain('请核对价格风险')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(api).toHaveBeenCalledTimes(1)
    await act(async () => button('确认发布').click())
    await act(async () => proceed())
    await act(async () => proceed())
    expect(native).not.toHaveBeenCalled()
    const payload = JSON.parse(api.mock.calls[1][1].body)
    expect(payload.targets).toEqual([{ id: 'b', version: '' }])
    expect(payload.plan).toEqual({ base: { mode: 'cost' }, overrides: { two: { mode: 'retail' } } })
    expect(host.querySelector('.ep-summary')?.textContent).toContain('当前生效 · 客户乙成本价')
    await act(async () => root.unmount())
  })
  it('supports rename, cancels pending requests on unmount and fails closed without the host', async () => {
    const root = createRoot(host)
    await act(async () => root.render(<ConfirmHost />))
    let result!: Promise<string | null>
    await act(async () => {
      result = promptText({ title: '重命名', message: '更改名称', label: '作品名称', initial: '旧名称' })
    })
    const input = document.querySelector<HTMLInputElement>('dialog input')!
    expect(input.value).toBe('旧名称')
    input.value = '  新名称  '
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(await result).toBe('新名称')
    let queued!: Promise<boolean>[]
    await act(async () => {
      queued = [confirmAction('一'), confirmAction('二')]
    })
    await act(async () => root.unmount())
    expect(await Promise.all(queued)).toEqual([false, false])
    expect(await confirmAction('确认')).toBe(false)
    expect(await promptText({ initial: '', label: '名称', message: '重命名' })).toBeNull()
  })
  it('selects a candidate by stable id after typing one character', async () => {
    vi.useFakeTimers()
    const root = createRoot(host),
      choose = vi.fn()
    api.mockResolvedValue(response({ items: [{ userId: 'account-1', name: '夯测试' }] }))
    await act(async () => root.render(<IssuerLookup choose={choose} disabled={false} />))
    await act(async () => fill('#issuer-lookup', '夯'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ action: 'candidates', q: '夯' })
    await act(async () => button('夯测试').click())
    expect(choose).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'account-1' }))
    await act(async () => root.unmount())
  })
  it('explicitly clears both limits without enabling the account or changing gifts', async () => {
    const root = createRoot(host),
      saved = vi.fn()
    Object.assign(HTMLDialogElement.prototype, { showModal: vi.fn(), close: vi.fn() })
    api.mockResolvedValue(response({ success: true }))
    await act(async () =>
      root.render(
        <IssuerLimits
          row={{ userId: 'a', name: '测试', quota: 100, fixedCode: { id: 'fc', maxUses: 10, usedCount: 4 } }}
          saved={saved}
          close={() => {}}
        />,
      ),
    )
    await act(async () => button('全部设为不限').click())
    await act(async () => button('保存配额').click())
    expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({
      action: 'limits',
      userId: 'a',
      codeId: 'fc',
      previousQuota: 100,
      previousMax: 10,
      quota: 0,
      maxUses: 0,
    })
    expect(saved).toHaveBeenCalledOnce()
    await act(async () => root.unmount())
  })
})
