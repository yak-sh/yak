/**
 * A phone's keyboard, for every surface on a page. While a field is typed in
 * and a keyboard covers part of the window, the page's root holds two
 * properties:
 *
 * - `--viewport-height`: how much of the window still shows. A surface as
 *   tall as the window takes `height: var(--viewport-height, 100dvh)`.
 * - `--keyboard-inset`: how much of its foot is covered, for a surface that
 *   stands on the foot or keeps its height and pads it.
 *
 * A surface that makes room by them says so in its CSS, and its fields take
 * focus without the browser moving the page: `--keyboard: fits` for one that
 * fills the window, whose page is also kept where it was, and
 * `--keyboard: floats` for one beside a page its reader can still scroll. iOS Safari
 * otherwise slides the whole page, fixed layers too, to centre where the
 * field stood when it took focus, which for a dialog still sliding in is
 * somewhere it is leaving. A field anywhere else is left to the browser.
 *
 * CSS alone cannot do this: on iOS the keyboard changes no viewport unit
 * before Safari 27.3, the first to read the viewport meta's
 * `interactive-widget=resizes-content`. Where that is read the window itself
 * shortens, nothing is covered, and no property is held.
 *
 * @module
 */

type Keys = EventTarget & { boundingRect: DOMRectReadOnly }
type Listen = (root: Document | ShadowRoot) => void

// A page runs several independently bundled scripts; one of them listens.
let KEY = Symbol.for('@yaks/ui/keyboard')
type Surface = Document & { [KEY]?: Listen }

let HEIGHT = '--viewport-height'
let INSET = '--keyboard-inset'

let UNTYPED = [
  'button',
  'checkbox',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
  'color',
]

/** Whether a person types or picks in `el`, so a keyboard comes up for it. */
export let editable = (el?: HTMLElement | null): boolean =>
  !!el && (el.isContentEditable || !!el.matches?.('textarea, select') ||
    !!el.matches?.('input') &&
      !UNTYPED.includes(el.getAttribute('type') ?? 'text'))

let keysOf = (win: Window) =>
  (win.navigator as Navigator & { virtualKeyboard?: Keys } | undefined)
    ?.virtualKeyboard

// The part of the window that shows, in its own pixels. Pinched larger, where
// it is shown is the person's, and only its height counts.
let shown = (win: Window) => {
  let view = win.visualViewport
  let scale = view?.scale ?? 1
  let top = scale == 1 ? view?.offsetTop ?? 0 : 0
  let bottom = top + Math.round((view?.height ?? win.innerHeight) * scale)
  let keys = keysOf(win)?.boundingRect
  if (keys?.height) bottom = Math.min(bottom, keys.top)
  return { top, bottom, scale }
}

/** Whether all of `el` shows, clear of a keyboard. */
export let inView = (el: HTMLElement): boolean => {
  let win = el.ownerDocument.defaultView
  if (!win?.innerHeight || !el.getBoundingClientRect) return true
  let box = el.getBoundingClientRect()
  let { top, bottom } = shown(win)
  return box.height > 0 && box.top >= top && box.bottom <= bottom
}

let bind = (doc: Document): Listen => {
  let win = doc.defaultView
  if (!win || !win.visualViewport && !keysOf(win)) return () => {}
  let style = doc.documentElement.style
  let roots = new Set<Document | ShadowRoot>()
  // Where the page was scrolled as the field took focus.
  let home: number | undefined

  let made = (el: Element) =>
    win.getComputedStyle?.(el).getPropertyValue('--keyboard').trim()
  let touch = () => !!win.matchMedia?.('(any-pointer: coarse)').matches

  // What is typed in. A frame's own field shows here only as the frame.
  let typing = () => {
    for (let root of roots) {
      let el = root.activeElement as HTMLElement | null
      if (editable(el) || el?.localName == 'iframe') return el!
    }
  }

  // Nothing is held while nothing is covered: the root's properties changing
  // restyle every element on the page.
  let publish = (room?: { height: number; bottom: number }) => {
    if (!room) {
      if (!style.getPropertyValue(HEIGHT)) return
      style.removeProperty(HEIGHT)
      style.removeProperty(INSET)
      return
    }
    let inset = Math.max(0, win.innerHeight - room.bottom)
    for (
      let [name, px] of [[HEIGHT, room.height], [INSET, inset]] as const
    ) {
      if (style.getPropertyValue(name) != `${px}px`) {
        style.setProperty(name, `${px}px`)
      }
    }
  }

  let read = (e?: Event) => {
    // Focus leaving is heard before it has gone.
    let field = e?.type == 'focusout' ? undefined : typing()
    if (!field) {
      home = undefined
      return publish()
    }
    let how = made(field)
    if (how != 'fits') home = undefined
    else if (e?.type == 'focusin') home ??= win.scrollY
    let { top, bottom, scale } = shown(win)
    let covered = bottom - top < win.innerHeight
    let was = style.getPropertyValue(HEIGHT)
    publish(covered ? { height: bottom - top, bottom } : undefined)
    if (!how || scale != 1) return
    // The browser was asked not to bring the field into view, so its surface
    // scrolls to it as the room changes, and never as a person scrolls away.
    let changed = e?.type == 'focusin' || e?.type == 'resize' ||
      was != style.getPropertyValue(HEIGHT)
    if (changed && touch() && field.localName != 'iframe' && !inView(field)) {
      field.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
    if (how != 'fits' || !covered) return
    home ??= win.scrollY
    if (top > 0 || win.scrollY != home) win.scrollTo(win.scrollX ?? 0, home)
  }

  // WebKit moves the page by the last focus it was given before it next
  // draws, so focus is given again, asking it not to. With the keyboard
  // already up it keeps the first one instead, so a tap gives focus before
  // the browser does, and again after.
  let giving = false
  let steady = (e: Event) => {
    if (giving || !touch()) return
    let at = (e.composedPath?.()[0] ?? e.target) as HTMLElement | null
    let el = at?.closest?.(
      'input, textarea, [contenteditable]',
    ) as HTMLElement | null | undefined
    if (!el || !editable(el) || !made(el)) return
    let active = [...roots].some((root) => root.activeElement == el)
    if (active == (e.type == 'mousedown')) return
    giving = true
    try {
      el.focus({ preventScroll: true })
    } finally {
      giving = false
    }
  }

  let listen: Listen = (root) => {
    if (roots.has(root)) return
    roots.add(root)
    for (let type of ['focusin', 'mousedown', 'click']) {
      root.addEventListener(type, steady, true)
    }
    // iOS does not always say a keyboard closed (around a swipe), so it is
    // read again as focus moves and a finger lifts.
    for (let type of ['focusin', 'focusout', 'touchend', 'touchcancel']) {
      root.addEventListener(type, read, true)
    }
    read()
  }
  win.addEventListener('resize', read)
  win.visualViewport?.addEventListener('resize', read)
  win.visualViewport?.addEventListener('scroll', read)
  keysOf(win)?.addEventListener('geometrychange', read)
  listen(doc)
  return listen
}

/** Hold `at`'s page to what shows over a keyboard. The first call on a page
 * binds it, for good; one from inside a shadow root adds that root's fields,
 * which its page cannot see. */
export let keyboard = (at: Node): void => {
  let doc = (at.ownerDocument ?? at) as Surface
  let listen = doc[KEY] ??= bind(doc)
  let root = at.getRootNode?.()
  if (root && root != doc && 'host' in root) listen(root as ShadowRoot)
}
