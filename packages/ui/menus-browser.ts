/** Anchoring and dismissal for native details menus. @module */
import { overlays } from './overlays.ts'
import { place } from './placement.ts'
import { resizes } from './resizes.ts'

/** Insert an additional action when a menu opens. Keep destructive
 * actions last, below the divider. */
export let menuButton = (menu: HTMLElement): HTMLButtonElement => {
  let button = menu.ownerDocument.createElement('button')
  button.type = 'button'
  button.className = 'Menu_Item'
  button.setAttribute('role', 'menuitem')
  let end = menu.querySelector('[role="separator"], .Menu_Item-danger')
  if (end) end.before(button)
  else (menu.querySelector('.Menu_List') ?? menu).append(button)
  return button
}

/** Follow menus rendered on the page and those drawn into it later. */
export let foldMenus = (doc: Document): void => {
  overlays(doc)
  let view = doc.defaultView
  let active: {
    fold: HTMLDetailsElement
    panel: HTMLElement
    trigger: HTMLElement
  } | undefined
  let hide = () => {
    if (!active) return
    let { panel } = active
    active = undefined
    observer?.disconnect()
    panel.hidePopover?.()
  }
  let position = () => {
    if (!active) return
    let { fold, panel, trigger } = active
    if (!fold.open || !panel.isConnected || !trigger.getClientRects().length) {
      fold.open = false
      return hide()
    }
    place(panel, trigger.getBoundingClientRect(), 'below')
  }
  let observer = typeof view?.ResizeObserver == 'function'
    ? resizes(view, position)
    : undefined
  let toggle = (fold: HTMLDetailsElement) => {
    if (active?.fold == fold) return position()
    if (!fold.open) return
    let panel = fold.querySelector<HTMLElement>(':scope > .Menu-popover')
    let trigger = fold.querySelector<HTMLElement>('summary')
    if (!panel?.showPopover || !trigger) return
    if (active) active.fold.open = false
    hide()
    active = { fold, panel, trigger }
    panel.showPopover()
    position()
    if (active) {
      observer?.observe(panel)
      observer?.observe(trigger)
    }
  }
  doc.addEventListener('toggle', (e) => {
    let node = e.target as HTMLDetailsElement
    if (node.matches('details')) toggle(node)
  }, true)
  for (let fold of doc.querySelectorAll<HTMLDetailsElement>('details[open]')) {
    toggle(fold)
  }
  view?.addEventListener('resize', position)
  view?.addEventListener('scroll', position, { capture: true, passive: true })
  view?.visualViewport?.addEventListener('resize', position)
  view?.visualViewport?.addEventListener('scroll', position)
  let outside = (e: Event) => {
    let target = e.target as Node
    if (active && !active.fold.contains(target)) {
      active.fold.open = false
      hide()
    }
    for (
      let menu of doc.querySelectorAll('details[data-menu][open]')
    ) {
      if (!menu.contains(target)) menu.removeAttribute('open')
    }
  }
  doc.addEventListener('click', outside)
  doc.addEventListener('focusin', outside)
}
