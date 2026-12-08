/**
 * What yaks.app's side-car does (@yaks/ui `Sidecar`): its tabs open one pane
 * at a time and close it again, the yak folds the tabs away (shutting an
 * open pane with them) and back, scrolling down folds them and scrolling up
 * brings them out, and edit mode takes the pill while it is on. Escape and a
 * press anywhere else shut the open pane.
 *
 * `step` is the whole of it as data. `bindSidecar` keeps a drawn side-car
 * moving by it, on a page or inside an app's shadow root alike: it marks
 * the root (`data-open`, `data-tucked`, `data-editing`), the tabs and the
 * panes, slides the capsule under the open tab and the panes the way the
 * tabs run, and has the yak play the opened tab's turn. A tab with no pane
 * of its own (edit) is the page's to answer: pressing it sends `sidecar-press`
 * naming it. Every change sends `sidecar` with what is open, and what was.
 * Every script on a page that moves the one side-car shares one binding of
 * it (`sidecar`).
 *
 * @module
 */
import { layer } from './keys.ts'

/** Which pane is open, whether the tabs are folded into the yak, and
 * whether edit mode has the pill. */
export type SidecarState = {
  open?: string
  tucked: boolean
  editing: boolean
}

/** What moves it: a tab pressed (one that opens a pane), the yak pressed,
 * the tabs folded away by the page, the page scrolled down or up, the open
 * pane shut, edit mode on or off. */
export type Move =
  | { type: 'tab'; name: string }
  | { type: 'yak' }
  | { type: 'tuck' }
  | { type: 'scroll'; down: boolean }
  | { type: 'close' }
  | { type: 'open'; name: string }
  | { type: 'edit'; on: boolean }

/** The state after `move`. A tab opens its pane, or shuts it if it is the
 * one open. The yak folds the tabs, shutting any open pane, and unfolds
 * them. Scrolling down folds them while nothing is open and edit mode is
 * off; scrolling up brings them out. */
export let step = (s: SidecarState, move: Move): SidecarState => {
  let { open: _, ...shut } = s
  switch (move.type) {
    case 'tab':
      return s.open == move.name
        ? shut
        : { ...s, open: move.name, tucked: false }
    case 'open':
      return { ...s, open: move.name, tucked: false }
    case 'close':
      return shut
    case 'tuck':
      return { ...shut, tucked: true }
    case 'yak':
      return s.open || !s.tucked
        ? { ...shut, tucked: true }
        : { ...s, tucked: false }
    case 'scroll':
      if (!move.down) return s.tucked ? { ...s, tucked: false } : s
      return s.open || s.editing || s.tucked ? s : { ...s, tucked: true }
    case 'edit':
      return { ...s, editing: move.on, tucked: false }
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
export type Change = { state: SidecarState; was: SidecarState }

// How far a page scrolls before the tabs fold or come back, and how far
// down it is before they fold at all.
let NUDGE = 12
let FOLD = 80

let PANE = '.Sidecar_Pane'
let ITEM = '.Sidecar_Item'

/** Keep the side-car `root` moving as its person presses and scrolls,
 * starting as its marks say. */
export let bindSidecar = (root: HTMLElement): Bound => {
  let doc = root.ownerDocument
  let win = doc.defaultView
  let pill = root.querySelector<HTMLElement>('.Sidecar_Pill')
  let bar = root.querySelector<HTMLElement>('.Sidecar_Bar')
  let capsule = pill?.querySelector<HTMLElement>('.Sidecar_Capsule') ??
    Object.assign(doc.createElement('span'), { className: 'Sidecar_Capsule' })
  capsule.setAttribute('aria-hidden', 'true')
  let items = () => [...root.querySelectorAll<HTMLElement>(ITEM)]
  let shownItems = () => items().filter((el) => !el.hidden)
  let paneOf = (name: string) =>
    root.querySelector<HTMLElement>(`${PANE}[data-pane="${name}"]`)
  let state: SidecarState = {
    open: root.dataset.open || undefined,
    tucked: root.hasAttribute('data-tucked'),
    editing: root.hasAttribute('data-editing'),
  }
  let unlayer: (() => void) | undefined

  // Each shown tab's place counted out from the yak, which the fold's
  // beats run by.
  let line = () => {
    let shown = shownItems()
    shown.forEach((el, i) => {
      el.style.setProperty('--i', String(shown.length - 1 - i))
    })
    root.style.setProperty('--n', String(shown.length))
    span()
  }
  // How far in from the window's right edge the bar reaches, for a page
  // whose own controls at its foot stop short of it (a chat's box). Only a
  // side-car in the page's own tree says so; one in an app's shadow keeps
  // to itself.
  let span = () => {
    if (!bar || !win || root.getRootNode() != doc) return
    let reach = win.innerWidth - bar.getBoundingClientRect().left
    doc.documentElement.style.setProperty('--sidecar-span', reach + 'px')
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
    on.prepend(capsule)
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
    let ends = (pane.getAnimations?.() ?? []).filter((a) =>
      a.effect?.getTiming().iterations != Infinity
    )
    let gone = () => {
      if (!pane.hasAttribute('data-going')) return
      pane.removeAttribute('data-going')
      if (pane.dataset.pane != state.open) pane.hidden = true
    }
    if (!ends.length) return gone()
    void Promise.all(ends.map((a) => a.finished.catch(() => {}))).then(gone)
  }
  let play = (name: string) => {
    root.removeAttribute('data-yak')
    void root.offsetWidth
    root.setAttribute('data-yak', name)
  }

  let draw = (was: SidecarState) => {
    let { open, tucked, editing } = state
    if (open) root.setAttribute('data-open', open)
    else root.removeAttribute('data-open')
    root.toggleAttribute('data-tucked', tucked)
    root.toggleAttribute('data-editing', editing)
    for (let el of items()) {
      if (el.hasAttribute('aria-pressed')) {
        el.setAttribute('aria-pressed', String(editing))
      } else el.setAttribute('aria-selected', String(el.dataset.item == open))
    }
    root.querySelector('.Sidecar_Yak')?.setAttribute(
      'aria-expanded',
      String(!tucked),
    )
    line()
    if (open != was.open) {
      let a = order(was.open), b = order(open)
      if (open && was.open) root.dataset.slide = b > a ? 'right' : 'left'
      else delete root.dataset.slide
      let leaving = was.open ? paneOf(was.open) : null
      if (leaving) going(leaving)
      unlayer?.()
      unlayer = undefined
      let coming = open ? paneOf(open) : null
      if (coming) {
        coming.removeAttribute('data-going')
        coming.hidden = false
        from(coming, open!)
        unlayer = layer(coming, () => move({ type: 'close' }), {
          opener: items().find((el) => el.dataset.item == open) ?? null,
          blur: false,
        })
      }
      if (open) play(open)
      else root.removeAttribute('data-yak')
    }
    if (editing && !was.editing) play('edit')
    place()
    waits()
  }

  let move = (m: Move) => {
    let was = state
    state = step(state, m)
    if (
      state.open == was.open && state.tucked == was.tucked &&
      state.editing == was.editing
    ) return
    draw(was)
    root.dispatchEvent(
      new (win?.CustomEvent ?? CustomEvent)<Change>('sidecar', {
        detail: { state, was },
      }),
    )
  }

  let click = (e: Event) => {
    let hit = (e.target as Element).closest?.(`${ITEM}, .Sidecar_Yak`) as
      | HTMLElement
      | null
    if (!hit || !root.contains(hit)) return
    if (hit.classList.contains('Sidecar_Yak')) return move({ type: 'yak' })
    let name = hit.dataset.item!
    if (paneOf(name)) return move({ type: 'tab', name })
    root.dispatchEvent(
      new (win?.CustomEvent ?? CustomEvent)('sidecar-press', {
        detail: { name },
      }),
    )
  }
  // A press anywhere but the side-car shuts what is open.
  let away = (e: Event) => {
    if (!state.open) return
    let path = e.composedPath?.() ?? []
    if (path.includes(root) || root.contains(e.target as Node)) return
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
  if (yak && !mark.isConnected) yak.append(mark)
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
  root.addEventListener('transitionend', span)
  doc.addEventListener('pointerdown', away)
  win?.addEventListener('scroll', scrolled, { passive: true })
  for (let pane of root.querySelectorAll<HTMLElement>(PANE)) {
    pane.hidden = pane.dataset.pane != state.open
  }
  draw({ ...state, open: undefined })

  return {
    root,
    move,
    state: () => state,
    stop: () => {
      unlayer?.()
      watch?.disconnect()
      changed?.disconnect()
      root.removeEventListener('click', click)
      root.removeEventListener('animationend', ended)
      root.removeEventListener('transitionend', span)
      if (root.getRootNode() == doc) {
        doc.documentElement.style.removeProperty('--sidecar-span')
      }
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
