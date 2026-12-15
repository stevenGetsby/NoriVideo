// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrefixButton } from '@/features/canvas/components/StudioEditorTools'
import { StudioRail, StudioViewport } from '@/features/canvas/components/StudioNavigation'

describe('canvas studio controls', () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })
  const click = (selector: string) => act(() => document.querySelector<HTMLButtonElement>(selector)!.click())
  it('keeps asset sources and quick references on distinct commands', () => {
    const shelf = vi.fn(),
      other = vi.fn()
    act(() =>
      root.render(
        <StudioRail
          shelf={false}
          focus={false}
          add={false}
          assets={false}
          organize={false}
          onShelf={shelf}
          onFocus={other}
          onAssets={other}
          onAdd={other}
          onLibrary={other}
          onUpload={other}
          onOrganize={other}
        />,
      ),
    )
    expect(Array.from(host.querySelectorAll('button'), (b) => b.title)).toEqual([
      '添加节点',
      '快捷引用',
      '作品资产与素材库',
      '本地上传',
      '整理画布',
      '专注模式',
    ])
    click('button[title=快捷引用]')
    expect(shelf).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
  })
  it('respects history availability and forwards the selected canvas tool', () => {
    const undo = vi.fn(),
      redo = vi.fn(),
      hand = vi.fn(),
      zoom = vi.fn(),
      other = vi.fn()
    act(() =>
      root.render(
        <StudioViewport
          hand={false}
          setHand={hand}
          zoom={0.75}
          setZoom={zoom}
          undo={undo}
          redo={redo}
          canUndo
          canRedo={false}
          inside={other}
          out={other}
          fit={other}
          map={false}
          toggleMap={other}
        />,
      ),
    )
    click('button[title=撤销]')
    click('button[title=重做]')
    click('button[title^=抓手]')
    click('button[title^=重置]')
    expect(undo).toHaveBeenCalledOnce()
    expect(redo).not.toHaveBeenCalled()
    expect(hand).toHaveBeenCalledWith(true)
    expect(zoom).toHaveBeenCalledWith(1)
  })
  it('does not create a prefix on cancel and blocks overwriting a changed source', () => {
    const save = vi.fn()
    const render = (value: string) =>
      act(() => root.render(<PrefixButton value={value} source="镜头要求" save={save} />))
    render('原有前置')
    click('button[title=视频统一前置提示词]')
    expect(document.querySelector<HTMLTextAreaElement>('.studio-prefix textarea')?.value).toBe('原有前置')
    render('另一处已更新')
    expect(document.querySelector<HTMLButtonElement>('.studio-prefix footer button:last-child')?.disabled).toBe(
      true,
    )
    click('.studio-prefix footer button')
    expect(save).not.toHaveBeenCalled()
  })
})
