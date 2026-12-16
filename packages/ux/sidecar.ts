/**
 * What yaks.app's side-car does (@yaks/ui `Sidecar`): its tabs open one pane
 * at a time and close it again, the yak folds the tabs away (shutting an
 * open pane with them) and back, scrolling down folds them and scrolling up
 * brings them out. Escape shuts the open pane. A press on the page does too,
 * unless the pane works with the page itself (`data-keep-open`).
 *
 * `step` is the whole of it as data. `bindSidecar` keeps a drawn side-car
 * moving by it, on a page or inside an app's shadow root alike: it marks
 * the root (`data-open`, `data-tucked`), the tabs and the panes, slides
 * the capsule under the open tab and the panes the way the tabs run, and
 * has the yak play the opened tab's turn. A pane may answer
 * more than one tab, its `data-pane` naming each: it stays open as the
 * capsule moves between them. A tab with no pane sends `sidecar-press`
 * naming it. Every change sends `sidecar` with what is open, and what was.
 * Every script on a page that moves the one side-car shares one binding of
 * it (`sidecar`).
 *
 * @module
 */
import { afterMotion } from '@yaks/ui/motion'
import { layer } from './keys.ts'
import { bindPaneViewport, paneVisible } from './pane-viewport.ts'
import { bindFold, presentFold, type SaveFold } from './sidecar-fold.ts'

/** Which pane is open, whether the tabs are folded into the yak, and the
 * person's saved fold. */
export type SidecarState = {
  open?: string
  tucked: boolean
  fold?: boolean
}

/** What moves it: a tab pressed (one that opens a pane), the yak pressed,
 * the tabs folded away by the page, the page scrolled down or up, the open
 * pane shut, or a fold preference received. */
export type Move =
  | { type: 'tab'; name: string }
  | { type: 'yak' }
  | { type: 'tuck' }
  | { type: 'scroll'; down: boolean }
  | { type: 'close'; focus?: boolean }
  | { type: 'open'; name: string; focus?: boolean }
  | { type: 'fold'; tucked: boolean }

/** The state after `move`. A tab opens its pane, or shuts it if it is the
 * one open. The yak folds the tabs, shutting any open pane, and unfolds
 * them. Scrolling down folds them while nothing is open. Scrolling up
 * brings them out. */
export let step = (s: SidecarState, move: Move): SidecarState => {
  let { open: _, ...shut } = s
  switch (move.type) {
    case 'tab':
      return s.open == move.name
        ? { ...shut, tucked: s.fold || s.tucked }
        : { ...s, open: move.name, tucked: false }
    case 'open':
      return { ...s, open: move.name, tucked: false }
    case 'close':
      return { ...shut, tucked: s.fold || s.tucked }
    case 'tuck':
      return { ...shut, tucked: true }
    case 'yak':
      return s.open || !s.tucked
        ? { ...shut, tucked: true }
        : { ...s, tucked: false }
    case 'scroll':
      if (!move.down) return s.tucked && !s.fold ? { ...s, tucked: false } : s
      return s.open || s.tucked ? s : { ...s, tucked: true }
    case 'fold':
      return { ...s, fold: move.tucked, tucked: !s.open && move.tucked }
  }
}

/** The side-car's answer: move it, read it, and let it go. */
export type Bound = {
  /** the side-car's element, which sends its changes */
  root: HTMLElement
  move: (m: Move) => void
  state: () => SidecarState
  stop: () => void
}

/** The event every change sends from the root. */
export type Change = {
  state: SidecarState
  was: SidecarState
  /** When the outgoing pane finishes moving, if it has an exit animation. */
  leaving?: Promise<void>
}

// How far a page scrolls before the tabs fold or come back, and how far
// down it is before they fold at all.
let NUDGE = 12
let FOLD = 80

let PANE = '.Sidecar_Pane'
let ITEM = '.Sidecar_Item'

/** A framed pane receives focus over its existing trusted channel. Mark it
 * ready in the same turn that sends its view. The observer will request
 * focus after that view is posted. */
export let paneFrame = (
  frame: HTMLIFrameElement,
  origin: string,
  name: string,
): { ready: boolean } => {
  frame.addEventListener(
    'sidecar-focus',
    () => frame.contentWindow?.postMessage({ name, type: 'focus' }, origin),
  )
  return {
    get ready() {
      return frame.hasAttribute('data-pane-ready')
    },
    set ready(value: boolean) {
      frame.toggleAttribute('data-pane-ready', value)
    },
  }
}

let firstField = (pane: HTMLElement) => {
  let selector = pane.dataset.firstField
  if (!selector || pane.hidden) return
  let field = pane.querySelector<HTMLElement>(selector)
  if (
    field && !field.matches(':disabled') && !field.closest('[hidden], [inert]')
  ) return field
}

/** The pane names its own writing field. Never guess from DOM order, which
 * may put a search box, attachment or editable quote ahead of it. A framed
 * field is the frame: the page hands it the focus, which a frame on another
 * origin may not take for itself before a press in it, then asks it to focus
 * its own field (`paneFrame`). */
export let focusFirstField = (pane: HTMLElement): boolean => {
  let field = firstField(pane)
  if (!field) return false
  if (paneVisible(field)) {
    field.focus({ preventScroll: true })
    if (field.localName == 'iframe') {
      let win = field.ownerDocument.defaultView
      field.dispatchEvent(
        new (win?.CustomEvent ?? CustomEvent)('sidecar-focus'),
      )
    }
  }
  return true
}

// A lazy composer can start the pane's animation when it arrives. Wait for
// the field first, then for motion, and let a later user action win.
let entering = (pane: HTMLElement) => {
  let doc = pane.ownerDocument
  let observer: MutationObserver | undefined
  let cancelled = false
  let stop = () => {
    cancelled = true
    observer?.disconnect()
    doc.removeEventListener('pointerdown', stop, true)
    doc.removeEventListener('focusin', stop, true)
    doc.defaultView?.removeEventListener('blur', stop)
  }
  doc.addEventListener('pointerdown', stop, true)
  doc.addEventListener('focusin', stop, true)
  doc.defaultView?.addEventListener('blur', stop)
  let ready = () => {
    if (cancelled) return
    if (firstField(pane)) {
      observer?.disconnect()
      void afterMotion(pane, () => {
        if (cancelled) return
        if (focusFirstField(pane)) stop()
        else ready()
      })
      return
    }
    let Observer = doc.defaultView?.MutationObserver
    if (!Observer) return stop()
    observer ??= new Observer(ready)
    observer.observe(pane, {
      subtree: true,
      childList: true,
      attributeFilter: ['hidden', 'disabled', 'inert', 'data-pane-ready'],
    })
  }
  ready()
  return stop
}

// Whether `pane` answers the tab `name`, one of those its `data-pane` names.
let answers = (pane: HTMLElement, name?: string) =>
  !!name && (pane.dataset.pane ?? '').split(/\s+/).includes(name)

/** Keep the side-car `root` moving as its person presses and scrolls,
 * starting as its marks say. */
export let bindSidecar = (root: HTMLElement, sendFold?: SaveFold): Bound => {
  let doc = root.ownerDocument
  let win = doc.defaultView
  let pill = root.querySelector<HTMLElement>('.Sidecar_Pill')
  let capsule = pill?.querySelector<HTMLElement>('.Sidecar_Capsule') ??
    Object.assign(doc.createElement('span'), { className: 'Sidecar_Capsule' })
  capsule.setAttribute('aria-hidden', 'true')
  let items = () => [...root.querySelectorAll<HTMLElement>(ITEM)]
  let shownItems = () => items().filter((el) => !el.hidden)
  let paneOf = (name: string) =>
    root.querySelector<HTMLElement>(`${PANE}[data-pane~="${name}"]`)
  let state: SidecarState = {
    open: root.dataset.open || undefined,
    tucked: root.hasAttribute('data-tucked'),
  }
  let unlayer: (() => void) | undefined
  let cancelFocus: (() => void) | undefined
  let unfit = bindPaneViewport(root)

  // Each shown tab's place counted out from the yak, which the fold's
  // beats run by.
  let line = () => {
    let shown = shownItems()
    shown.forEach((el, i) => {
      el.style.setProperty('--i', String(shown.length - 1 - i))
    })
    root.style.setProperty('--n', String(shown.length))
  }
  // The capsule under the open tab, sliding there from the tab it was
  // under, as wide as each, on the tokens' beat and spring.
  let place = () => {
    let on = state.open
      ? items().find((el) => el.dataset.item == state.open)
      : undefined
    if (!on) return capsule.remove()
    if (capsule.parentElement == on) return
    let was = capsule.isConnected
      ? capsule.getBoundingClientRect?.()
      : undefined
    on.insertBefore(capsule, on.firstChild)
    let now = capsule.getBoundingClientRect?.()
    let style = win?.getComputedStyle?.(root)
    if (!was?.width || !now?.width || !capsule.animate || !style) return
    capsule.animate([
      { translate: `${was.left - now.left}px 0`, width: `${was.width}px` },
      { translate: '0 0', width: `${now.width}px` },
    ], {
      duration: parseFloat(style.getPropertyValue('--motion-slow')) || 0,
      easing: style.getPropertyValue('--ease-spring').trim() || 'ease-out',
    })
  }
  // The pane grows out of its tab.
  let from = (pane: HTMLElement, name: string) => {
    let tab = items().find((el) => el.dataset.item == name)
    if (!tab?.getBoundingClientRect) return
    let at = tab.getBoundingClientRect()
    let box = pane.getBoundingClientRect()
    if (!box.width) return
    pane.style.setProperty(
      '--sidecar-from',
      `${Math.round(at.left + at.width / 2 - box.left)}px`,
    )
  }
  let order = (name?: string) =>
    name ? shownItems().findIndex((el) => el.dataset.item == name) : -1
  let going = (pane: HTMLElement) => {
    pane.setAttribute('data-going', '')
    return afterMotion(pane, () => {
      if (!pane.hasAttribute('data-going')) return
      pane.removeAttribute('data-going')
      if (!answers(pane, state.open)) pane.hidden = true
    })
  }
  let play = (name: string) => {
    root.removeAttribute('data-yak')
    void root.offsetWidth
    root.setAttribute('data-yak', name)
  }

  let draw = (was: SidecarState) => {
    let { open, tucked } = state
    let motion: Promise<void> | undefined
    if (open) root.setAttribute('data-open', open)
    else root.removeAttribute('data-open')
    presentFold(root, tucked)
    for (let el of items()) {
      el.setAttribute('aria-selected', String(el.dataset.item == open))
    }
    line()
    if (open != was.open) {
      let a = order(was.open), b = order(open)
      if (open && was.open) root.dataset.slide = b > a ? 'right' : 'left'
      else delete root.dataset.slide
      let leaving = was.open ? paneOf(was.open) : null
      let coming = open ? paneOf(open) : null
      if (leaving && leaving != coming) motion = going(leaving)
      unlayer?.()
      unlayer = undefined
      if (coming) {
        if (coming != leaving) {
          coming.removeAttribute('data-going')
          coming.hidden = false
          from(coming, open!)
        }
        unlayer = layer(coming, () => move({ type: 'close' }), {
          opener: items().find((el) => el.dataset.item == open) ?? null,
          blur: false,
        })
      }
      if (open) play(open)
      else root.removeAttribute('data-yak')
    }
    place()
    waits()
    return motion
  }

  let move = (m: Move) => {
    let was = state
    state = step(state, m)
    if (m.type == 'yak' && fold) {
      state.fold = state.tucked
      fold.choose(state.tucked)
    }
    if (state.open == was.open && state.tucked == was.tucked) return
    if (state.open != was.open) cancelFocus?.()
    let leaving = draw(was)
    let open = state.open
    root.dispatchEvent(
      new (win?.CustomEvent ?? CustomEvent)<Change>('sidecar', {
        detail: { state, was, leaving },
      }),
    )
    // The host owns entry motion and the visible tabs of a framed sidecar.
    if (root.dataset.focus == 'parent') return
    if (m.type == 'close' && m.focus && !state.open) {
      let opener = state.tucked
        ? yak
        : items().find((el) => el.dataset.item == was.open)
      opener?.focus({ preventScroll: true })
    }
    if (
      open && open != was.open && state.open == open &&
      (m.type == 'tab' || m.type == 'open' && m.focus !== false)
    ) {
      let pane = paneOf(open)
      if (pane?.dataset.firstField) cancelFocus = entering(pane)
    }
  }

  let fold = bindFold(
    root,
    (tucked) => move({ type: 'fold', tucked }),
    sendFold,
  )
  if (fold) state = { ...state, tucked: fold.tucked, fold: fold.tucked }

  let click = (e: Event) => {
    let hit = (e.target as Element).closest?.(
      `${ITEM}, .Sidecar_Yak, [data-panel-close]`,
    ) as HTMLElement | null
    if (!hit || !root.contains(hit)) return
    if (hit.hasAttribute('data-panel-close')) {
      if (state.open && paneOf(state.open)?.contains(hit)) {
        move({ type: 'close', focus: true })
      }
      return
    }
    if (hit.classList.contains('Sidecar_Yak')) return move({ type: 'yak' })
    let name = hit.dataset.item!
    if (paneOf(name)) return move({ type: 'tab', name })
    root.dispatchEvent(
      new (win?.CustomEvent ?? CustomEvent)('sidecar-press', {
        detail: { name },
      }),
    )
  }
  // A closed shadow root hides its descendants from composedPath() at
  // the document. Remember the press while the sidecar can still see it.
  let inside: Event | undefined
  let within = (e: Event) => {
    inside = e
  }
  let away = (e: Event) => {
    if (!state.open || inside === e) return
    if (paneOf(state.open)?.hasAttribute('data-keep-open')) return
    move({ type: 'close' })
  }
  let last = win?.scrollY ?? 0
  let scrolled = () => {
    let y = win!.scrollY
    let by = y - last
    if (Math.abs(by) < NUDGE) return
    last = y
    if (by > 0 && y < FOLD) return
    move({ type: 'scroll', down: by > 0 })
  }
  // Tucked, the yak says what waits on the tabs: the sum of their counts,
  // or a mark alone where only a dot waits.
  let yak = root.querySelector<HTMLElement>('.Sidecar_Yak')
  let mark = yak?.querySelector<HTMLElement>('.Badge') ??
    Object.assign(doc.createElement('span'), { className: 'Badge' })
  if (yak && !mark.isConnected) yak.appendChild(mark)
  let waits = () => {
    let shown = shownItems()
    let n = shown.flatMap((el) => [...el.querySelectorAll('.Badge')])
      .reduce((sum, b) => sum + (parseInt(b.textContent ?? '') || 0), 0)
    let dot = shown.some((el) =>
      [...el.querySelectorAll<HTMLElement>('.Sidecar_Unread')].some((d) =>
        !d.hidden
      )
    )
    let says = n ? String(n) : ''
    if (mark.textContent != says) mark.textContent = says
    mark.hidden = !n && !dot
  }
  let ended = (e: Event) => {
    let name = (e as AnimationEvent).animationName ?? ''
    if (/^Sidecar-(hop|wave|nod|scribble)$/.test(name)) {
      root.removeAttribute('data-yak')
    }
  }
  let Observer = win?.ResizeObserver
  let watch = Observer && pill ? new Observer(line) : undefined
  if (pill) watch?.observe(pill)
  let Mutation = win?.MutationObserver
  let changed = Mutation && pill ? new Mutation(waits) : undefined
  changed?.observe(pill!, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ['hidden'],
  })
  waits()
  root.addEventListener('click', click)
  root.addEventListener('animationend', ended)
  root.addEventListener('pointerdown', within)
  doc.addEventListener('pointerdown', away)
  if (yak) win?.addEventListener('scroll', scrolled, { passive: true })
  for (let pane of root.querySelectorAll<HTMLElement>(PANE)) {
    pane.hidden = !answers(pane, state.open)
  }
  draw({ ...state, open: undefined })

  return {
    root,
    move,
    state: () => state,
    stop: () => {
      cancelFocus?.()
      unfit()
      fold?.stop()
      unlayer?.()
      watch?.disconnect()
      changed?.disconnect()
      root.removeEventListener('click', click)
      root.removeEventListener('animationend', ended)
      root.removeEventListener('pointerdown', within)
      doc.removeEventListener('pointerdown', away)
      win?.removeEventListener('scroll', scrolled)
    },
  }
}

// The side-car each root is bound as, shared by every script on the page
// that moves it (the dock, the setup steps), across copies of them.
let BOUND = Symbol.for('@yaks/ux/sidecar')

/** The side-car `root` bound once (`bindSidecar`), however many scripts
 * ask for it. */
export let sidecar = (root: HTMLElement): Bound =>
  (root as HTMLElement & { [BOUND]?: Bound })[BOUND] ??= bindSidecar(root)
