import { useEffect, useRef, type PointerEvent } from 'react'

/** Only the grip captures gestures. Editing a price or scrolling elsewhere stays native. */
export function ModelGrip({ index, move }: { index: number; move: (offset: number) => void }) {
  const cleanup = useRef<() => void>(() => {})
  useEffect(() => () => cleanup.current(), [])
  function start(event: PointerEvent<HTMLSpanElement>) {
    if (!event.isPrimary || event.button !== 0) return
    const grip = event.currentTarget
    const row = grip.closest<HTMLElement>('[data-sort-row]')
    const list = row?.parentElement
    if (!row || !list) return
    const id = event.pointerId
    grip.setPointerCapture(id)
    let frame = 0
    let x = event.clientX, y = event.clientY
    let target: HTMLElement | null = null
    let scroll: HTMLElement | null = list
    while (scroll && !(scroll.scrollHeight > scroll.clientHeight && /auto|scroll/.test(getComputedStyle(scroll).overflowY))) scroll = scroll.parentElement
    function paint() {
      const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-sort-row]')
      if (target !== hit) target?.removeAttribute('data-drop')
      target = hit && hit.parentElement === list && hit !== row ? hit : null
      if (target) target.dataset.drop = Number(target.dataset.sortRow) < index ? 'before' : 'after'
      const box = scroll?.getBoundingClientRect()
      const direction = y < Math.max(0, box?.top ?? 0) + 48 ? -1 : y > Math.min(innerHeight, box?.bottom ?? innerHeight) - 48 ? 1 : 0
      if (direction) (scroll ?? window).scrollBy(0, direction * 10)
      frame = requestAnimationFrame(paint)
    }
    function drag(e: globalThis.PointerEvent) { if (e.pointerId === id) { x = e.clientX; y = e.clientY } }
    function finish(e: globalThis.PointerEvent) {
      if (e.pointerId !== id) return
      drag(e)
      cancelAnimationFrame(frame)
      paint()
      const destination = target?.dataset.sortRow
      reset()
      if (destination !== undefined) move(Number(destination) - index)
    }
    function cancel(e: KeyboardEvent) { if (e.key === 'Escape') reset() }
    function reset() {
      cancelAnimationFrame(frame)
      row?.removeAttribute('data-moving')
      target?.removeAttribute('data-drop')
      grip.removeEventListener('pointermove', drag)
      grip.removeEventListener('pointerup', finish)
      grip.removeEventListener('lostpointercapture', reset)
      window.removeEventListener('keydown', cancel)
      window.removeEventListener('blur', reset)
      if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id)
      cleanup.current = () => {}
    }
    cleanup.current = reset
    grip.addEventListener('pointermove', drag)
    grip.addEventListener('pointerup', finish)
    grip.addEventListener('lostpointercapture', reset)
    window.addEventListener('keydown', cancel)
    window.addEventListener('blur', reset)
    row.dataset.moving = 'true'
    paint()
  }
  return <span className="model-grip" title="拖动排序，Esc 取消。也可使用上下移按钮" onPointerDown={start}>
    <svg width="12" height="20" viewBox="0 0 12 20" fill="currentColor" aria-hidden>{[4,10,16].flatMap(y => [3,9].map(x => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" />))}</svg>
  </span>
}
