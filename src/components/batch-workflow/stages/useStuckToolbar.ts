import { useCallback, useRef, useState } from 'react'

/** Callback ref + flag that is true while a sticky .wf-stage-toolbar is pinned to the top of the workbench scroller. */
export function useStuckToolbar<T extends HTMLElement = HTMLDivElement>() {
  const [stuck, setStuck] = useState(false)
  const observerRef = useRef<IntersectionObserver | null>(null)

  const ref = useCallback((node: T | null) => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (!node || typeof IntersectionObserver === 'undefined') {
      setStuck(false)
      return
    }
    // A pinned toolbar sits flush with the scroller edge, so it pokes 1px past the inset root and drops below ratio 1.
    const observer = new IntersectionObserver(
      ([entry]) => {
        const rootTop = entry.rootBounds?.top ?? 0
        setStuck(entry.intersectionRatio < 1 && entry.boundingClientRect.top <= rootTop)
      },
      { root: node.closest('.wf-workbench-scroll'), rootMargin: '-1px 0px 0px 0px', threshold: 1 },
    )
    observer.observe(node)
    observerRef.current = observer
  }, [])

  return [ref, stuck] as const
}
