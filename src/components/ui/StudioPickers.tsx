'use client'

import { useEffect } from 'react'
import { normalizeSearchText } from '@/lib/frameos/fuzzy-match'

// Keep the actual form control, options, validation and React change handlers intact.
function single(target: EventTarget | null) {
  return target instanceof HTMLSelectElement && (target.size || 0) <= 1 && !target.multiple &&
    !target.matches(':disabled,[data-native-picker]') ? target : null
}

export function installStudioPickers() {
  let current: HTMLSelectElement | null = null
  let close = () => {}
  function open(select: HTMLSelectElement, initial = '') {
    close()
    if (!select.isConnected) return
    current = select
    const controller = new AbortController()
    const { signal } = controller
    const panel = document.createElement('div')
    const topLayer = typeof panel.showPopover === 'function'
    panel.className = 'studio-choice'
    if (topLayer) panel.setAttribute('popover', 'manual')
    const input = document.createElement('input')
    const label = select.labels?.[0]?.firstChild
    const title = select.getAttribute('aria-label') || (label && !label.contains(select) && label.textContent?.trim().slice(0, 20)) || '选项'
    input.type = 'search'
    input.autocomplete = 'off'
    input.placeholder = `搜索${title}…`
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-label', `搜索${title}`)
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-autocomplete', 'list')
    input.value = initial
    const list = document.createElement('div')
    list.id = 'studio-choice-list'
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', title)
    input.setAttribute('aria-controls', list.id)
    panel.append(input, list)
    const anchor = select.getBoundingClientRect()
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth
    const width = Math.min(viewportWidth - 20, Math.max(224, anchor.width))
    const below = window.innerHeight - anchor.bottom
    const above = below < 280 && anchor.top > below
    panel.style.width = `${width}px`
    panel.style.left = `${Math.max(10, Math.min(anchor.left, viewportWidth - width - 10))}px`
    panel.style[above ? 'bottom' : 'top'] = `${(above ? window.innerHeight - anchor.top : anchor.bottom) + 6}px`
    panel.style.maxHeight = `${Math.max(104, (above ? anchor.top : below) - 18)}px`
    const host = select.closest(topLayer ? 'dialog[open], [popover]:popover-open' : 'dialog[open]') || document.body
    host.append(panel)
    if (topLayer) panel.showPopover()
    select.dataset.studioOpen = ''
    let active = -1
    let options: HTMLOptionElement[] = []
    const observer = new MutationObserver(() => {
      if (!single(select)) close()
      else render()
    })
    observer.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'value'] })
    const removal = new MutationObserver(() => { if (!select.isConnected || !panel.isConnected) close() })
    removal.observe(document.body, { childList: true, subtree: true })
    close = () => {
      removal.disconnect()
      observer.disconnect()
      controller.abort()
      panel.remove()
      delete select.dataset.studioOpen
      current = null
      close = () => {}
    }
    function dismiss() {
      close()
      select.focus({ preventScroll: true })
    }
    function choose(index: number) {
      const option = options[index]
      if (!option || option.matches(':disabled') || !select.isConnected || !single(select) || select.options[option.index] !== option) return
      dismiss()
      if (option.selected) return
      select.selectedIndex = option.index
      select.dispatchEvent(new Event('input', { bubbles: true }))
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    function highlight(index: number) {
      list.children[active]?.classList.remove('is-active')
      active = index
      const item = list.children[index] as HTMLElement | undefined
      if (!item) { input.removeAttribute('aria-activedescendant'); return }
      item.classList.add('is-active')
      input.setAttribute('aria-activedescendant', item.id)
      item.scrollIntoView?.({ block: 'nearest' })
    }
    function render() {
      const query = normalizeSearchText(input.value)
      options = Array.from(select.options).filter(option => !option.closest('[hidden]') && (!query || normalizeSearchText(option.label || option.text).includes(query)))
      list.replaceChildren()
      let selected = -1
      for (const [i, option] of options.entries()) {
        const row = document.createElement('div')
        row.id = `${list.id}-${i}`
        row.setAttribute('role', 'option')
        row.setAttribute('aria-selected', String(option.selected))
        row.setAttribute('aria-disabled', String(option.matches(':disabled')))
        const group = option.closest('optgroup')?.label
        const text = option.label || option.text
        row.textContent = group ? `${group} · ${text}` : text
        row.title = row.textContent
        row.onclick = () => choose(i)
        list.append(row)
        if (option.selected && !option.matches(':disabled')) selected = i
      }
      if (!options.length) list.textContent = '没有匹配的选项'
      highlight(selected >= 0 ? selected : options.findIndex(option => !option.matches(':disabled')))
    }
    list.onmousedown = event => event.preventDefault()
    input.oninput = render
    input.onkeydown = event => {
      event.stopPropagation()
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Tab') { dismiss(); return }
      if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Escape') return dismiss()
      if (event.key === 'Enter') return choose(active)
      const step = event.key === 'ArrowDown' ? 1 : -1
      for (let i = active + step; i >= 0 && i < options.length; i += step) {
        if (!options[i].matches(':disabled')) { highlight(i); break }
      }
    }
    function outside(event: Event) {
      if (!panel.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside, { capture: true, signal })
    document.addEventListener('focusin', outside, { capture: true, signal })
    document.addEventListener('scroll', outside, { capture: true, signal })
    window.addEventListener('resize', close, { signal })
    input.focus({ preventScroll: true })
    render()
  }
  const mouse = (event: MouseEvent) => {
    const select = single(event.target)
    if (select && event.button === 0 && !event.defaultPrevented) {
      event.preventDefault()
      open(select)
    }
  }
  const keyboard = (event: KeyboardEvent) => {
    const select = single(event.target)
    if (!select || event.isComposing || event.ctrlKey || event.metaKey || event.defaultPrevented) return
    if (event.key.length !== 1 && !['Enter', 'ArrowDown', 'ArrowUp', 'F4'].includes(event.key)) return
    event.preventDefault()
    open(select, event.key.length === 1 ? event.key.trim() : '')
  }
  const click = (event: MouseEvent) => {
    const select = single(event.target)
    if (select && !event.defaultPrevented) {
      event.preventDefault()
      if (current !== select) open(select)
    }
  }
  document.addEventListener('mousedown', mouse)
  document.addEventListener('keydown', keyboard)
  document.addEventListener('click', click)
  return () => {
    close()
    document.removeEventListener('mousedown', mouse)
    document.removeEventListener('keydown', keyboard)
    document.removeEventListener('click', click)
  }
}

export function StudioPickers() {
  useEffect(installStudioPickers, [])
  return null
}
