// Page context is gathered outside the frame. Control values stay on the page.
import { trailOf } from '@yaks/feedback/capture'
import { OMIT, visibleText } from '@yaks/ux/screen'
import type { PageContext } from './operator-panel.ts'

let words = (text: string | null | undefined) =>
  text?.trim().replace(/\s+/g, ' ').slice(0, 120) ?? ''

let read = (el: Element | null) => el ? words(visibleText(el)) : ''

/** The selection's endpoints can be public while the text between is private. */
export let selected = (doc: Document) => {
  let sel = doc.getSelection?.()
  if (!sel || sel.isCollapsed || sel.rangeCount != 1) return
  let range = sel.getRangeAt(0)
  let node = range.commonAncestorContainer
  let el = node.nodeType == 1 ? node as Element : node.parentElement
  if (!el || el.closest(OMIT)) return
  if (
    node == el &&
    [...el.querySelectorAll(OMIT)].some((excluded) =>
      range.intersectsNode(excluded)
    )
  ) return
  return { el, text: String(sel).trim().slice(0, 800) }
}

let labelOf = (el: Element) => {
  let named = el.getAttribute('aria-labelledby')?.split(/\s+/).map((id) =>
    read(el.ownerDocument.getElementById(id))
  ).join(' ')
  return named ||
    words(el.getAttribute('aria-label') ?? el.getAttribute('name'))
}

let label = (el: Element) => {
  if (el.closest(OMIT)) return el.localName
  return labelOf(el) ||
    (el.matches('section,article,nav,main,aside')
      ? read(el.querySelector('h1,h2,h3,h4,h5,h6'))
      : el.matches('h1,h2,h3,h4,h5,h6,a,button,p,li')
      ? read(el)
      : '') ||
    el.id || el.localName
}

export let pathOf = (el: Element | null): string => {
  let path = el ? [label(el)] : []
  for (
    let at = el?.parentElement;
    at && path.length < 3;
    at = at.parentElement
  ) {
    if (!at.matches('section,article,nav,main,aside,li,[aria-label]')) continue
    let title = label(at)
    if (path[0] != title) path.unshift(title)
  }
  return path.join(' → ').slice(0, 160)
}

let recentOf = (win: Window, key: string) => {
  let store = 'yaks:operator-path:' + key
  let path: string[] = []
  try {
    let stored = JSON.parse(win.sessionStorage.getItem(store) ?? '[]')
    if (Array.isArray(stored)) {
      path = stored.filter((v) => typeof v == 'string').slice(-4)
    }
  } catch { /* storage is optional */ }
  return () => {
    let current = win.location.pathname.slice(0, 140)
    if (path.at(-1) != current) {
      path = [...path, current].slice(-4)
      try {
        win.sessionStorage.setItem(store, JSON.stringify(path))
      } catch { /* storage is optional */ }
    }
    return path
  }
}

let safe = (el: Element | null) =>
  el && !el.closest('yaks-corner, yaks-operator-chat') ? el : null

/** The window a page is seen in: its size, which a picture of it is made
 * at, and whether it is a phone's and dark. */
export let viewportOf = (
  win: Window,
): NonNullable<PageContext['viewport']> => ({
  width: win.innerWidth,
  height: win.innerHeight,
  device: win.matchMedia('(max-width: 620px), (pointer: coarse)').matches
    ? 'phone'
    : 'desktop',
  theme: win.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light',
})

export let snapshotOf = (doc: Document, key: string) => {
  let win = doc.defaultView!
  let view = win as Window & typeof globalThis
  let recent = recentOf(win, key)
  let pointer: Element | null = null, focus: Element | null = null
  let remember = (event: Event) => {
    let el = event.target instanceof view.Element ? safe(event.target) : null
    if (!el) return
    if (event.type == 'focusin') focus = el
    else pointer = el
  }
  win.addEventListener('pointermove', remember, { passive: true })
  win.addEventListener('pointerdown', remember, { passive: true })
  win.addEventListener('focusin', remember)
  recent()
  let details = () => {
    let { el, text: passage } = selected(doc) ?? {}
    return {
      viewport: viewportOf(win),
      scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY) },
      ...passage && el
        ? { selection: passage, element: pathOf(el), surroundings: read(el) }
        : {},
      pointer: pointer?.isConnected ? pathOf(pointer) : '',
      focus: focus?.isConnected ? pathOf(focus) : '',
    }
  }
  return {
    moved: recent,
    details,
    capture: (page: PageContext): PageContext => {
      let width = win.innerWidth, height = win.innerHeight
      let headings = [
        ...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]'),
      ]
        .filter((el) => {
          let { top, right, bottom, left } = el.getBoundingClientRect()
          return top < height && bottom > 0 && left < width && right > 0 &&
            !el.closest(OMIT) &&
            win.getComputedStyle(el).visibility == 'visible'
        }).slice(0, 4).map(read).filter(Boolean)
      return {
        ...page,
        ...details(),
        headings,
        trail: trailOf(win).slice(-12),
        recentPages: recent(),
      }
    },
  }
}
