// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { ShotVoiceClipDialog } from '@/components/batch-workflow/stages/ShotVoiceClipDialog'
import type { VideoShotTake, WorkflowAssetItem } from '@/lib/batch-workflow/types'
let host: HTMLDivElement, root: Root
const extract = vi.fn(), bind = vi.fn(), close = vi.fn()
const take = { takeIndex: 2, taskId: 'task', durationSec: 10 } as VideoShotTake
const characters = [{ id: 'role', name: '林晚', kind: 'character', voiceMaterialId: 'old' }] as WorkflowAssetItem[]
function button(text: string) {
  const b = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text))
  if (!b) throw new Error(`Missing button ${text}`)
  return b
}
async function click(text: string) { await act(async () => { button(text).click() }) }
beforeEach(async () => {
  vi.clearAllMocks()
  extract.mockResolvedValue({ materialId: 'voice', url: '/media/voice', title: '镜头 3 · v2 · 0–10 秒', durationSeconds: 10 })
  bind.mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await act(async () => { root.render(<ShotVoiceClipDialog shotId="shot" title="来源镜头" take={take} videoUrl="/video/take.mp4"
    characters={characters} onExtract={extract} onBind={bind} onClose={close} />) })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks() })
it('requires a successful extraction and explicit speaker confirmation before replacing the voice', async () => {
  expect(document.activeElement).toBe(document.querySelector('[role=dialog]'))
  await click('截取音频')
  expect(extract).toHaveBeenCalledWith({ shotId: 'shot', takeIndex: 2, taskId: 'task', startSec: 0, endSec: 10 })
  await click('林晚')
  expect(button('绑定到角色卡').disabled).toBe(true)
  expect(document.body.textContent).toContain('原音频仍保留')
  await act(async () => { (document.querySelector('input[type=checkbox]') as HTMLInputElement).click() })
  await click('绑定到角色卡')
  expect(bind).toHaveBeenCalledWith({ assetItemId: 'role', voiceMaterialId: 'voice' })
  expect(close).toHaveBeenCalledOnce()
})
it('keeps the extracted sample available after a concurrent binding conflict', async () => {
  await click('截取音频'); await click('林晚')
  bind.mockRejectedValueOnce(new Error('服务器已有更新'))
  await act(async () => { (document.querySelector('input[type=checkbox]') as HTMLInputElement).click() })
  await click('绑定到角色卡')
  expect(document.querySelector('[role=alert]')?.textContent).toContain('已有更新')
  expect(button('试听截取音频')).toBeTruthy()
  expect(close).not.toHaveBeenCalled()
})
it('shows extraction failures without enabling voice binding and closes with Escape', async () => {
  extract.mockRejectedValueOnce(new Error('没有音轨'))
  await click('截取音频')
  expect(document.querySelector('[role=alert]')?.textContent).toBe('没有音轨')
  expect(bind).not.toHaveBeenCalled()
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(close).toHaveBeenCalledOnce()
})
