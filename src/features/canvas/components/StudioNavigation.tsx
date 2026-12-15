import { useState, useRef } from 'react'
import { ViewportPopover } from '@/components/ui/viewport-popover'
import Plus from '@/components/ui/icons/ph/plus'
import Minus from '@/components/ui/icons/ph/minus'
import Grid from '@/components/ui/icons/ph/squares-four'
import Folder from '@/components/ui/icons/ph/folder-simple'
import Upload from '@/components/ui/icons/ph/upload-simple'
import Tree from '@/components/ui/icons/ph/tree-structure'
import Frame from '@/components/ui/icons/ph/frame-corners'
import Fit from '@/components/ui/icons/ph/arrows-out-simple'
import MapIcon from '@/components/ui/icons/ph/map-trifold'
import Undo from '@/components/ui/icons/ph/arrow-u-up-left'
import Redo from '@/components/ui/icons/ph/arrow-u-up-right'
import { createIcon } from '@/components/ui/icons/ph/createIcon'
const Pointer = createIcon('Pointer', 'M43 28 225 108 144 136 114 218Z')
const Hand = createIcon(
  'Hand',
  'M75 123V54a15 15 0 0 1 30 0v50-72a15 15 0 1 1 30 0v72-59a15 15 0 0 1 30 0v62-39a15 15 0 0 1 30 0v82c0 110-125 96-143 33l-24-57c-6-20 16-29 28-12l19 27Z',
)

type Action = () => void
export function StudioRail(p: {
  add: boolean
  assets: boolean
  shelf: boolean
  focus: boolean
  organize: boolean
  onAdd: Action
  onShelf: Action
  onAssets: Action
  onLibrary: Action
  onUpload: Action
  onFocus: Action
  onOrganize: Action
}) {
  const [menu, show] = useState(false)
  const folder = useRef<HTMLButtonElement>(null)
  return (
    <div className="nori-canvas-tool-rail studio-rail" aria-label="画布工具栏">
      <button type="button" title="添加节点" className="is-primary" aria-expanded={p.add} onClick={p.onAdd}>
        <Plus />
      </button>
      <button type="button" title="快捷引用" aria-expanded={p.shelf} onClick={p.onShelf}>
        <Grid />
      </button>
      <button
        type="button"
        ref={folder}
        title="作品资产与素材库"
        aria-expanded={menu}
        className={p.assets ? 'is-open' : ''}
        onClick={() => show(!menu)}
      >
        <Folder />
      </button>
      {menu && (
        <ViewportPopover
          anchorRef={folder}
          onClose={() => show(false)}
          preferredSide="below"
          width={180}
          maxHeight={160}
          className="studio-folder fos-viewport-theme"
          role="menu"
          aria-label="资产来源"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              show(false)
              p.onAssets()
            }}
          >
            作品资产
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              show(false)
              p.onLibrary()
            }}
          >
            从素材库选择
          </button>
        </ViewportPopover>
      )}
      <button type="button" title="本地上传" aria-label="本地上传" onClick={p.onUpload}>
        <Upload />
      </button>
      <i />
      <button type="button" title="整理画布" aria-expanded={p.organize} onClick={p.onOrganize}>
        <Tree />
      </button>
      <button type="button" title="专注模式" aria-pressed={p.focus} onClick={p.onFocus}>
        <Frame />
      </button>
    </div>
  )
}
export function StudioViewport(p: {
  hand: boolean
  setHand: (v: boolean) => void
  zoom: number
  setZoom: (v: number) => void
  out: Action
  inside: Action
  fit: Action
  map: boolean
  toggleMap: Action
  undo: Action
  redo: Action
  canUndo: boolean
  canRedo: boolean
}) {
  const percent = Math.round(p.zoom * 100)
  return (
    <div className="nori-canvas-viewport-controls studio-viewport" aria-label="画布视图控制">
      <button type="button" title="选择 (V)" aria-pressed={!p.hand} onClick={() => p.setHand(false)}>
        <Pointer />
      </button>
      <button type="button" title="抓手工具 (H)" aria-pressed={p.hand} onClick={() => p.setHand(true)}>
        <Hand />
      </button>
      <i />
      <button type="button" title="缩小" onClick={p.out}>
        <Minus />
      </button>
      <input
        aria-label="画布缩放"
        type="range"
        min={15}
        max={500}
        value={percent}
        onChange={(event) => p.setZoom(Number(event.target.value) / 100)}
      />
      <button type="button" title="放大" onClick={p.inside}>
        <Plus />
      </button>
      <button type="button" title="重置为 100%" onClick={() => p.setZoom(1)}>
        {percent}%
      </button>
      <i />
      <button type="button" title="适应画布" onClick={p.fit}>
        <Fit />
      </button>
      <button type="button" title="画布小地图" aria-pressed={p.map} onClick={p.toggleMap}>
        <MapIcon />
      </button>
      <i />
      <button type="button" title="撤销" disabled={!p.canUndo} onClick={p.undo}>
        <Undo />
      </button>
      <button type="button" title="重做" disabled={!p.canRedo} onClick={p.redo}>
        <Redo />
      </button>
    </div>
  )
}
