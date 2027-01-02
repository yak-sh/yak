/**
 * Binds every item's menu on the page, and on those later pages swap in
 * (./context-menu.ts): a right-click on an item, a finger held on it, or the
 * menu key or Shift+F10 while it holds the focus opens its menu, at the
 * pointer or under the item; its ⋯ opens it under the ⋯. The arrow keys, Home
 * and End walk the open menu's items; Escape, Tab, a press elsewhere or a
 * press on an item closes it, and the focus goes back to what opened it. An
 * item that copies or shares does so here, and a copied link says so.
 *
 * A right-click on a selection, a field or an item with nothing to offer
 * is left to the browser. So is a finger held on a link within an item, which gives the
 * phone's own menu for a link (Copy, Open, Share), and a finger held on an
 * item's words, which selects them: there the menu opens from the ⋯, or a
 * finger held on the item's chrome (its icon, its margins). An item that is
 * itself a link or a button (an app in the side) keeps its menu throughout.
 *
 * @module
 */
import { place, placeAt } from '@yaks/ui/placement'
import { menuButton } from '@yaks/ui/menus-browser'
import { leave } from '@yaks/ui/motion'
import {
  HOLD,
  ITEM,
  moved,
  opensMenu,
  SLOP,
  WANTED,
} from './context-menu-keys.ts'
import type { MenuEntity } from './context-menu.ts'

// The items of an open menu a person can press.
let items = (menu: HTMLElement) => [
  ...menu.querySelectorAll<HTMLElement>(
    '[role="menuitem"]:not([disabled]):not([hidden])',
  ),
]

let typing = (el: Element) =>
  el.closest('input, textarea, select, [contenteditable]')

/** Offer an action beside selected text within one item, keeping the
 * selection intact until the button is clicked. */
export let selectionAction = (
  doc: Document,
  signal: AbortSignal,
  popup: () => HTMLElement,
  action: (menu: HTMLElement, text: string) => (() => void) | undefined,
): void => {
  let button: HTMLElement | undefined
  let run: (() => void) | undefined
  let hide = () => {
    button?.remove()
    run = undefined
  }
  let show = () => {
    let selected = doc.getSelection?.()
    if (!selected || selected.isCollapsed || selected.rangeCount != 1) {
      return hide()
    }
    let range = selected.getRangeAt(0)
    let node = range.commonAncestorContainer
    let el = node.nodeType == 1 ? node as Element : node.parentElement
    let id = el?.closest(`[${ITEM}]`)?.getAttribute(ITEM)
    let menu = id && doc.getElementById(id)
    if (!el || !menu || typing(el) || el.closest('[role="menu"]')) return hide()
    let text = selected.toString()
    run = text.trim() ? action(menu, text) : undefined
    if (!run) return hide()
    if (!button) {
      button = popup()
      button.addEventListener('pointerdown', (e) => e.preventDefault())
      button.addEventListener('click', () => {
        let press = run
        hide()
        doc.getSelection()?.removeAllRanges()
        press?.()
      })
    }
    if (!button.isConnected) {
      doc.body.append(button)
      button.showPopover?.()
    }
    place(button, range.getBoundingClientRect(), 'above')
  }
  doc.addEventListener('selectionchange', show, { signal })
  doc.addEventListener('scroll', hide, { signal, capture: true, passive: true })
  doc.addEventListener('keydown', (e) => {
    if (e.key == 'Escape') hide()
  }, { signal })
  signal.addEventListener('abort', hide, { once: true })
}

// The element `sel` names at or around what an event happened on.
let near = (target: EventTarget | null, sel: string) => {
  let el = target as Element | null
  return (el?.closest ? el.closest(sel) : null) as HTMLElement | null
}

/** The subject of a press on Ask, ready for a host's composer. */
export let askTarget = (target: EventTarget | null): MenuEntity | undefined => {
  let button = near(target, '[data-ask-entity]')
  if (!button) return
  let { askEntity: eid, askTitle: title, askSpace: space } = button.dataset
  if (eid && title) return { eid, title, ...space && { space } }
}

// Resolve against the current page on every open, including menus drawn
// lazily and ones retained across navigation.
let offerAsk = (menu: HTMLElement) => {
  let { menuEntity: eid, menuTitle: title, menuSpace: space, menuOperator } =
    menu.dataset
  let button = menu.querySelector<HTMLElement>('[data-ask-entity]')
  if (!eid && !button) return
  let name = menu.ownerDocument.querySelector<HTMLElement>(
    '[data-operator-name]',
  )?.dataset.operatorName
  if (!name || !eid) return button?.remove()
  button ??= menuButton(menu)
  button.textContent = `Ask ${menuOperator || name}`
  button.dataset.askEntity = eid
  button.dataset.askTitle = title || 'This item'
  if (space) button.dataset.askSpace = space
  else delete button.dataset.askSpace
}

// What can hold the focus: the item, else the first thing in it that can,
// such as its link or the summary of its fold, which the focus goes back to when its menu closes.
let FOCUSABLE =
  'a[href], button:not([disabled]), summary, input, select, textarea, [tabindex]:not([tabindex="-1"])'
let focusable = (item: HTMLElement) =>
  item.matches(FOCUSABLE)
    ? item
    : item.querySelector<HTMLElement>(FOCUSABLE) ?? item

let MENU = '[role="menu"]:is(.Menu, [data-menu-entity])'
let open = (menu: HTMLElement) =>
  typeof menu.hidePopover == 'function' && menu.matches(':popover-open')

// Whether a finger held on `el` is the browser's rather than `item`'s: on a
// link within the item, or on words outside a control, which it selects.
let CONTROL = 'a[href], button, summary'
let browsers = (el: Element, item: Element) => {
  let control = el.closest(CONTROL)
  if (control) {
    return control != item && item.contains(control) &&
      control.matches('a[href]')
  }
  return [...el.childNodes].some((n) =>
    n.nodeType == 3 && !!n.textContent?.trim()
  )
}

// Say `words` in a corner for a moment (@yaks/ui `Toast`), clear of the dock.
let toast = (doc: Document, words: string, after: After) => {
  let region = doc.createElement('div')
  region.className = 'Toast'
  region.setAttribute('role', 'status')
  region.style.setProperty('--toast-offset', '5rem')
  doc.body.append(region)
  let item = doc.createElement('div')
  item.className = 'Toast_Item Surface Surface-raised'
  item.textContent = words
  region.append(item)
  after(4000, () => void leave(item).then(() => region.remove()))
}

// Put a link on the clipboard and say whether it is there.
let copyLink = async (doc: Document, url: string, after: After) => {
  let words = 'Link copied.'
  try {
    await navigator.clipboard.writeText(url)
  } catch {
    // No clipboard, or the person's browser refused it.
    words = `The link could not be copied: ${url}`
  }
  toast(doc, words, after)
}

// Hand `url` to the share sheet, or put it on the clipboard where there is
// none (a desktop browser) or the sheet was refused.
let share = async (doc: Document, url: string, after: After) => {
  if (navigator.share) {
    try {
      return await navigator.share({ url })
    } catch (e) {
      if ((e as DOMException).name == 'AbortError') return
    }
  }
  await copyLink(doc, url, after)
}

/** Run `then` in `ms`; the answer cancels it. */
export type After = (ms: number, then: () => void) => () => void

let timer: After = (ms, then) => {
  let at = setTimeout(then, ms)
  return () => clearTimeout(at)
}

/** Follow every item's menu in `doc`, now and as its pages are drawn anew;
 * `after` keeps time for a long press. */
export let contextMenus = (doc: Document, after: After = timer): void => {
  let key = Symbol.for('@yaks/ux/context-menu')
  if (key in doc) return
  Object.defineProperty(doc, key, { value: true })
  // The open menu, what gets the focus back when it closes, and what held the
  // focus before it opened, which the browser gives it back to on its own.
  let shown:
    | { menu: HTMLElement; back: HTMLElement | null; prior: Element | null }
    | undefined
  let held: { cancel: () => void; x: number; y: number } | undefined
  // A long press ends in a click the menu must not see as a press on the item.
  let swallow = false
  // Whether the last press was a finger's, whose hold on a link is the
  // browser's.
  let finger = false

  // A link made whole against the page: a path, the page's own address's.
  let whole = (link: string) => new URL(link, doc.URL).href

  // The item's menu, asked of the script that draws it where it is not on
  // the page yet (`WANTED`).
  let menuFor = (item: Element) => {
    let id = item.getAttribute(ITEM) ?? ''
    let menu = doc.getElementById(id)
    if (menu || !id) return menu
    let { CustomEvent } = doc.defaultView ?? globalThis
    item.dispatchEvent(new CustomEvent(WANTED, { bubbles: true, detail: id }))
    return doc.getElementById(id)
  }

  let show = (
    menu: HTMLElement,
    back: HTMLElement | null,
    at: { x: number; y: number; align?: 'right' },
  ) => {
    letGo()
    if (!menu.showPopover) return
    shown = { menu, back, prior: doc.activeElement }
    if (!open(menu)) menu.showPopover()
    placeAt(menu, at.x, at.y, at.align)
    for (let more of doc.querySelectorAll(`[popovertarget="${menu.id}"]`)) {
      more.setAttribute('aria-expanded', 'true')
    }
    items(menu)[0]?.focus({ preventScroll: true })
  }

  let atItem = (item: Element) => {
    let box = item.getBoundingClientRect()
    return { x: box.left + Math.min(24, box.width / 2), y: box.bottom }
  }

  // The item under `target` and its menu, where it has one to offer.
  let found = (target: EventTarget | null) => {
    let el = target as Element | null
    if (!el?.closest || el.closest('[role="menu"]') || typing(el)) return
    let selection = doc.getSelection?.()
    if (
      selection && !selection.isCollapsed && selection.containsNode(el, true)
    ) return
    let item = el.closest<HTMLElement>(`[${ITEM}]`)
    let menu = item && menuFor(item)
    if (!item || !menu) return
    offerAsk(menu)
    return items(menu).length ? { item, menu } : undefined
  }

  let letGo = () => {
    held?.cancel()
    held = undefined
  }

  doc.addEventListener('contextmenu', (e) => {
    // Within a menu of ours, the browser's own would cover it.
    if (near(e.target, MENU)) {
      return e.preventDefault()
    }
    let at = found(e.target)
    if (!at || finger && browsers(e.target as Element, at.item)) return
    e.preventDefault()
    // The browser's own answer to a long press or a menu key, after ours.
    if (shown?.menu == at.menu) return
    let keyed = !e.clientX && !e.clientY
    show(
      at.menu,
      at.item.contains(doc.activeElement) && doc.activeElement != doc.body
        ? doc.activeElement as HTMLElement
        : focusable(at.item),
      keyed ? atItem(at.item) : { x: e.clientX, y: e.clientY },
    )
  })

  doc.addEventListener('pointerdown', (e) => {
    letGo()
    swallow = false
    finger = e.pointerType == 'touch'
    if (!finger) return
    let at = found(e.target)
    if (!at || browsers(e.target as Element, at.item)) return
    let { clientX: x, clientY: y } = e
    held = {
      x,
      y,
      cancel: after(HOLD, () => {
        swallow = true
        show(at.menu, focusable(at.item), { x, y })
      }),
    }
  })
  doc.addEventListener('pointermove', (e) => {
    if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > SLOP) {
      letGo()
    }
  })
  for (let end of ['pointerup', 'pointercancel', 'scroll']) {
    doc.addEventListener(end, letGo, { capture: true, passive: true })
  }

  doc.addEventListener('click', (e) => {
    if (swallow) {
      swallow = false
      if (!near(e.target, '[role="menu"]')) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
    }
    let pressed = near(e.target, '[role="menuitem"]')
    let menu = pressed?.closest<HTMLElement>('[role="menu"]')
    if (!pressed || !menu) return
    let { copy, link: copied, share: link } = pressed.dataset
    if (copy != null) void navigator.clipboard?.writeText(copy)
    if (copied != null) void copyLink(doc, whole(copied), after)
    if (link != null) void share(doc, whole(link), after)
    // The menu closes, and a dialog it opens takes its place: opened by the
    // press itself, the dialog would hold the menu open under it, its
    // invoker's popover.
    let dialog = pressed.getAttribute('popovertarget')
    if (dialog) e.preventDefault()
    if (open(menu)) menu.hidePopover?.()
    if (dialog) doc.getElementById(dialog)?.showPopover?.()
  }, true)

  doc.addEventListener('keydown', (e) => {
    let menu = near(e.target, '[role="menu"]')
    if (menu && open(menu)) {
      if (e.key == 'Tab') return menu.hidePopover?.()
      let all = items(menu)
      let to = moved(e.key, all.indexOf(e.target as HTMLElement), all.length)
      if (to == undefined) return
      e.preventDefault()
      all[to].focus()
      return
    }
    if (!opensMenu(e)) return
    let at = found(e.target)
    if (!at) return
    e.preventDefault()
    show(at.menu, e.target as HTMLElement, atItem(at.item))
  })

  // A ⋯ opens its menu as the browser shows it: under the ⋯, from its right.
  // A menu closing gives the focus back to what opened it.
  doc.addEventListener('toggle', (e) => {
    let menu = e.target as HTMLElement
    if (!menu.matches?.(MENU)) return
    let mores = doc.querySelectorAll<HTMLElement>(
      `[popovertarget="${menu.id}"]`,
    )
    if ((e as ToggleEvent).newState == 'open') {
      if (shown?.menu == menu) return
      let more = [...mores].find((b) => b == doc.activeElement) ?? mores[0]
      if (!more) return
      offerAsk(menu)
      if (!items(menu).length) return menu.hidePopover?.()
      let box = more.getBoundingClientRect()
      show(menu, more, { x: box.right, y: box.bottom + 4, align: 'right' })
      return
    }
    for (let more of mores) more.setAttribute('aria-expanded', 'false')
    if (shown?.menu != menu) return
    let { back, prior } = shown
    shown = undefined
    let at = doc.activeElement
    let lost = !at || at == doc.body || at == prior || menu.contains(at)
    if (lost && back?.isConnected) back.focus({ preventScroll: true })
  }, true)
}
