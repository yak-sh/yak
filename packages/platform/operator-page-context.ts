// Page context is gathered outside the frame. Control values stay on the page.
import type { PageContext } from './operator-panel.ts'

export let PRIVATE =
  'input, textarea, select, [contenteditable], [data-private], [data-sensitive]'

let words = (text: string | null | undefined) =>
  text?.trim().replace(/\s+/g, ' ').slice(0, 120) ?? ''

let labelOf = (el: Element) => {
  let field = el as HTMLInputElement
  let label = [...field.labels ?? []].map((l) => words(l.textContent)).join(' ')
  if (label) return label
  let named = el.getAttribute('aria-labelledby')?.split(/\s+/).map((id) =>
    words(el.ownerDocument.getElementById(id)?.textContent)
  ).join(' ')
  return named ||
    words(el.getAttribute('aria-label') ?? el.getAttribute('name'))
}

let label = (el: Element) => {
  if (el.closest(PRIVATE)) return labelOf(el) || el.localName
  return labelOf(el) ||
    (el.matches('section,article,nav,main,aside')
      ? words(el.querySelector('h1,h2,h3,h4,h5,h6')?.textContent)
      : el.matches('h1,h2,h3,h4,h5,h6,a,button,p,li')
      ? words(el.textContent)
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

type Crumbs = { category: string; message: string }[]
let crumbKey = Symbol.for('yaks.report-context')
let errorsOf = (win: Window) => {
  let host = win as Window & { [crumbKey]?: () => Crumbs }
  return (host[crumbKey]?.() ?? [])
    .slice(-4)
    .map(({ category, message }) => `${category}: ${message}`)
}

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
  return {
    moved: recent,
    capture: (page: PageContext): PageContext => {
      let width = win.innerWidth, height = win.innerHeight
      let headings = [
        ...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]'),
      ]
        .filter((el) => {
          let { top, right, bottom, left } = el.getBoundingClientRect()
          return top < height && bottom > 0 && left < width && right > 0 &&
            !el.closest(PRIVATE) &&
            win.getComputedStyle(el).visibility == 'visible'
        }).slice(0, 4).map((el) => words(el.textContent)).filter(Boolean)
      let sel = doc.getSelection()
      let anchor = sel?.anchorNode
      let el = anchor?.nodeType == 1 ? anchor as Element : anchor?.parentElement
      let passage = el && !el.closest(PRIVATE) && sel && !sel.isCollapsed
        ? String(sel).trim().slice(0, 800)
        : ''
      let surroundings = passage && el ? words(el.textContent) : ''
      return {
        ...page,
        viewport: viewportOf(win),
        scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY) },
        headings,
        ...(passage && el ? { selection: passage, element: pathOf(el) } : {}),
        ...(surroundings ? { surroundings } : {}),
        pointer: pointer?.isConnected ? pathOf(pointer) : '',
        focus: focus?.isConnected ? pathOf(focus) : '',
        errors: errorsOf(win),
        recentPages: recent(),
      }
    },
  }
}
