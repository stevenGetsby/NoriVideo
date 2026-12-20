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
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { configurable: true, value: true })
    this.dispatchEvent(new Event('pause'))
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { configurable: true, value: false })
    this.dispatchEvent(new Event('play'))
    return Promise.resolve()
  })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await act(async () => { root.render(<ShotVoiceClipDialog shotId="shot" title="来源镜头" take={take} videoUrl="/video/take.mp4"
    characters={characters} onExtract={extract} onBind={bind} onClose={close} />) })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks() })
it('plays first and marks the current playback positions without interrupting listening', async () => {
  const source = document.querySelector('video')!
  await click('播放原片')
  expect(source.paused).toBe(false)
  await act(async () => { source.currentTime = 2; source.dispatchEvent(new Event('timeupdate')) })
  source.currentTime = 2.3
  await click('设为起点')
  expect((document.querySelector('[aria-label="截取起点"]') as HTMLInputElement).value).toBe('2.3')
  expect(source.paused).toBe(false)
  expect(source.currentTime).toBe(2.3)
  await act(async () => { source.currentTime = 6.7; source.dispatchEvent(new Event('timeupdate')) })
  await click('设为终点')
  expect((document.querySelector('[aria-label="截取终点"]') as HTMLInputElement).value).toBe('6.7')
  expect(source.paused).toBe(false)
  expect(extract).not.toHaveBeenCalled()
  await click('截取音频')
  expect(extract).toHaveBeenCalledWith(expect.objectContaining({ startSec: 2.3, endSec: 6.7 }))
})
it('stops only selected-range playback at the endpoint and allows resuming the original beyond it', async () => {
  const source = document.querySelector('video')!
  await act(async () => { source.currentTime = 4; source.dispatchEvent(new Event('timeupdate')) })
  await click('设为终点')
  await click('试听选段')
  expect(source.currentTime).toBe(0)
  await act(async () => { source.currentTime = 4.1; source.dispatchEvent(new Event('timeupdate')) })
  expect(source.paused).toBe(true)
  await click('播放原片')
  await act(async () => { source.currentTime = 5; source.dispatchEvent(new Event('timeupdate')) })
  expect(source.paused).toBe(false)
  expect(document.querySelector('[aria-label="原片播放进度"]')).toBeTruthy()
})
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
async function openLibrary(preview = vi.fn().mockResolvedValue({ token: 'version', title: '主角色图', inherited: true, replace: true })) {
  await act(async () => { root.render(<ShotVoiceClipDialog key="sync" shotId="shot" title="来源镜头" take={take} videoUrl="/video/take.mp4"
    characters={characters} onExtract={extract} onPreviewLibrary={preview} onBind={bind} onClose={close} />) })
  await click('截取音频'); await click('林晚')
  const toggle = document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]
  expect(toggle.checked).toBe(false)
  expect(preview).not.toHaveBeenCalled()
  await act(async () => toggle.click())
  return [...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
}
it('defaults to the selected workflow character even when library preview is available', async () => {
  const preview = vi.fn()
  await act(async () => root.render(<ShotVoiceClipDialog key="local" shotId="shot" title="来源镜头" take={take} videoUrl="/video/take.mp4" characters={characters} onExtract={extract} onPreviewLibrary={preview} onBind={bind} onClose={close} />))
  await click('截取音频'); await click('林晚')
  expect(preview).not.toHaveBeenCalled()
  await act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
  await click('绑定到角色卡')
  expect(bind).toHaveBeenCalledWith({ assetItemId: 'role', voiceMaterialId: 'voice' })
})
it('closes without changing either binding when replacement is cancelled', async () => {
  const [speaker] = await openLibrary()
  await act(async () => speaker.click())
  await click('关闭')
  expect(bind).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})
it('forgets sync and replacement consent after closing and reopening the same shot', async () => {
  const preview = vi.fn().mockResolvedValue({ token: 'first', title: '角色图', replace: true })
  function Room() {
    const [open, setOpen] = React.useState(true)
    return open ? <ShotVoiceClipDialog shotId="shot" title="来源镜头" take={take} videoUrl="/video/take.mp4"
      characters={characters} onExtract={extract} onPreviewLibrary={preview} onBind={bind} onClose={() => setOpen(false)} />
      : <button onClick={() => setOpen(true)}>重新打开</button>
  }
  const switches = () => [...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
  await act(async () => root.render(<Room />))
  await click('截取音频'); await click('林晚')
  expect(switches()[1].checked).toBe(false)
  await act(async () => switches()[1].click())
  await act(async () => switches()[0].click())
  expect(button('绑定并同步到资产库').disabled).toBe(true)
  await act(async () => switches()[2].click())
  expect(button('绑定并同步到资产库').disabled).toBe(false)
  await click('关闭')
  expect(bind).not.toHaveBeenCalled()
  await click('重新打开')
  expect(switches()).toHaveLength(0)
  await click('截取音频'); await click('林晚')
  expect(switches().map(input => input.checked)).toEqual([false, false])
  expect(preview).toHaveBeenCalledTimes(1)
  await act(async () => switches()[1].click())
  expect(switches()[2].checked).toBe(false)
  expect(preview).toHaveBeenCalledTimes(2)
  await act(async () => switches()[1].click())
  await act(async () => switches()[0].click())
  await click('绑定到角色卡')
  expect(bind.mock.calls).toEqual([[{ assetItemId: 'role', voiceMaterialId: 'voice' }]])
})
it('requires separate confirmation to replace a library voice even for an inherited look', async () => {
  const [speaker, sync, replace] = await openLibrary()
  expect(sync.checked).toBe(true)
  expect(document.body.textContent).toContain('主角色「主角色图」')
  await act(async () => speaker.click())
  expect(button('绑定并同步到资产库').disabled).toBe(true)
  await act(async () => replace.click())
  await click('绑定并同步到资产库')
  expect(bind).toHaveBeenCalledWith({ assetItemId: 'role', voiceMaterialId: 'voice', librarySync: { token: 'version', replace: true } })
})
it('distinguishes the existing workflow voice from an unvoiced personal card', async () => {
  const [speaker, sync, replace] = await openLibrary(vi.fn().mockResolvedValue({ token: 'personal', title: '角色图', personal: true, replace: false }))
  expect(sync.checked).toBe(true)
  expect(replace).toBeUndefined()
  expect(document.body.textContent).toContain('我的个人库')
  expect(document.body.textContent).toContain('当前工作流中')
  await act(async () => speaker.click())
  await click('绑定并同步到资产库')
  expect(bind).toHaveBeenCalledWith({ assetItemId: 'role', voiceMaterialId: 'voice', librarySync: { token: 'personal', replace: false } })
})
it('allows explicit local-only binding when the library image is unavailable', async () => {
  const [speaker, sync] = await openLibrary(vi.fn().mockRejectedValue(new Error('无可用图片')))
  expect(document.body.textContent).toContain('无可用图片')
  expect(button('绑定并同步到资产库').disabled).toBe(true)
  await act(async () => sync.click())
  await act(async () => speaker.click())
  await click('绑定到角色卡')
  expect(bind).toHaveBeenCalledWith({ assetItemId: 'role', voiceMaterialId: 'voice' })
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
