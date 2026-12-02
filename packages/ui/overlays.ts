/** Escape dismissal shared by browser and terminal overlays. @module */

type Close = () => boolean | void

/** An overlay's focus return and visibility while it is on the stack. */
export type OverlayOptions = {
  opener?: HTMLElement | null
  shown?: () => boolean
  blur?: boolean
}

type Entry = {
  node: HTMLElement
  close: Close
  opener?: HTMLElement | null
  shown: () => boolean
  blur: boolean
}

type State = { entries: Entry[]; escaped: WeakMap<Event, Element> }

// The hosted page runs several independently bundled scripts.
let key = Symbol.for('@yaks/ui/overlays')
type Surface = Document & { [key]?: State }

let live = (doc: Document) => {
  let state = (doc as Surface)[key]
  if (!state) return
  state.entries = state.entries.filter(({ node }) => node.isConnected)
  return state
}

/** The last overlay opened and still shown. A caller can restrict its scope. */
export let frontOverlay = (
  doc: Document,
  within: (node: HTMLElement) => boolean = () => true,
): HTMLElement | undefined =>
  live(doc)?.entries.findLast(({ node, shown }) => shown() && within(node))
    ?.node

let editable = (node: HTMLElement | null) =>
  node?.isContentEditable ||
  node?.matches('textarea, select') ||
  node?.matches('input') &&
    ![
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
    ].includes(node.getAttribute('type') ?? 'text')

let fieldIn = (doc: Document, top: Entry): HTMLElement | undefined => {
  let field = doc.activeElement as HTMLElement | null
  if (
    top.blur && field && editable(field) &&
    (top.node.contains(field) || field == top.opener)
  ) return field
}

/** Consume Escape once, including the browser's own close request. Returns
 * the overlay dismissed by this event for hosts that also keep a cursor. */
export let escapeOverlay = (
  doc: Document,
  e: KeyboardEvent,
): Element | undefined => {
  if (e.key != 'Escape' || e.isComposing) return
  let state = live(doc)
  let top = state?.entries.findLast(({ shown }) => shown())
  if (e.defaultPrevented) return state?.escaped.get(e)
  if (!state || !top) return
  e.preventDefault()
  e.stopPropagation()
  if (e.repeat) return
  let field = fieldIn(doc, top)
  if (field) {
    field.blur()
    return
  }
  let closed = dismiss(top)
  if (closed) state.escaped.set(e, closed)
  return closed
}

let dismiss = ({ node, close, opener }: Entry): Element | undefined => {
  if (close() === false) return
  if (opener?.isConnected) opener.focus()
  return node
}

/** Close the front overlay, also used by the browser's vim key bindings. */
export let dismissOverlay = (doc: Document): Element | undefined => {
  let top = live(doc)?.entries.findLast(({ shown }) => shown())
  if (top) return dismiss(top)
}

let inPopover = (node: HTMLElement) =>
  typeof node.hidePopover == 'function' && node.matches(':popover-open')

let exposed = (node: HTMLElement): boolean => {
  if (!node.ownerDocument.body) return true
  if (node.closest('[hidden], dialog:not([open])')) return false
  for (let at = node.parentElement; at; at = at.parentElement) {
    if (
      at.hasAttribute('popover') && typeof at.hidePopover == 'function' &&
      !inPopover(at)
    ) return false
  }
  return true
}

let detailsMenu = 'details.Menu_Fold, details[data-menu]'

/** Request a dialog close through its cancel event. */
export let requestCancel = (node: HTMLElement): boolean => {
  let view = node.ownerDocument.defaultView as typeof globalThis | null
  return node.dispatchEvent(
    new (view?.Event ?? Event)('cancel', {
      cancelable: true,
    }),
  )
}

let native = (
  doc: Document,
  node: HTMLElement,
  opener?: HTMLElement | null,
) => {
  let state = (doc as Surface)[key]!
  if (state.entries.some((e) => e.node == node)) return
  opener ??= doc.activeElement as HTMLElement | null
  if (opener && node.contains(opener)) opener = null
  if (node.hasAttribute('popover')) {
    // A folded menu's summary owns dismissal and focus return.
    if (node.matches('details > .Menu-popover')) return
    openOverlay(node, () => node.hidePopover(), {
      opener,
      shown: () => inPopover(node),
    })
  } else if (node.matches('dialog')) {
    let modal = node as HTMLDialogElement
    openOverlay(modal, () => {
      if (modal.getAttribute('closedby') == 'none') return false
      if (modal.requestClose) modal.requestClose()
      else if (requestCancel(modal)) modal.close?.()
      return !modal.hasAttribute('open')
    }, {
      opener,
      shown: () => modal.hasAttribute('open'),
    })
  } else if (node.matches(detailsMenu)) {
    openOverlay(node, () => {
      node.removeAttribute('open')
    }, {
      opener: node.querySelector('summary'),
      shown: () => node.hasAttribute('open'),
    })
  }
}

let forget = (state: State, node: HTMLElement) => {
  state.entries = state.entries.filter((entry) => entry.node != node)
}

let nativeOpen = (node: HTMLElement) =>
  node.matches('dialog[open], details[open]') ||
  node.hasAttribute('popover') && inPopover(node)

/** Observe native dialog, popover and menu openings. Call once when binding a
 * server-rendered page, or with a kit part that has just mounted. */
export let overlays = (doc: Document = document, node?: HTMLElement): void => {
  let surface = doc as Surface
  if (surface[key]) {
    if (node && nativeOpen(node)) native(doc, node)
    return
  }
  let state: State = surface[key] = { entries: [], escaped: new WeakMap() }
  doc.addEventListener('keydown', (e) => {
    if (e.key != 'Escape') return
    let top = live(doc)?.entries.findLast(({ shown }) => shown())
    // A focused editor gets to cancel its edit before we fall back to blur.
    if (top && !fieldIn(doc, top)) escapeOverlay(doc, e)
  }, true)
  doc.addEventListener('keydown', (e) => escapeOverlay(doc, e))
  if (!doc.body) return

  let toggle = (event: Event) => {
    let e = event as ToggleEvent
    let node = e.target as HTMLElement
    if (!node?.matches) return
    if (e.newState == 'closed') forget(state, node)
    if (e.newState == 'open') {
      native(doc, node, (e.source ?? undefined) as HTMLElement | undefined)
    }
  }
  doc.addEventListener('beforetoggle', toggle, true)
  doc.addEventListener('toggle', toggle, true)
  for (
    let node of doc.querySelectorAll<HTMLElement>(
      'dialog[open], details[open], [popover]',
    )
  ) {
    if (nativeOpen(node)) native(doc, node)
  }
  // Setting open directly and older dialogs do not send beforetoggle.
  let Observer = doc.defaultView?.MutationObserver
  if (!Observer) return
  new Observer((changes) => {
    for (let { target } of changes) {
      let node = target as HTMLElement
      if (nativeOpen(node)) native(doc, node)
      else if (node.matches('dialog, details')) forget(state, node)
    }
  }).observe(doc.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ['open'],
  })
}

/** Put an open overlay on its document's stack. Call the returned function
 * when it closes or unmounts. */
export let openOverlay = (
  node: HTMLElement,
  close: Close,
  {
    opener = node.ownerDocument.activeElement as HTMLElement | null,
    shown = () => !node.hasAttribute('hidden'),
    blur = true,
  }: OverlayOptions = {},
): () => void => {
  let doc = node.ownerDocument
  overlays(doc)
  let state = (doc as Surface)[key]!
  let entry = {
    node,
    close,
    opener,
    shown: () => shown() && exposed(node),
    blur,
  }
  forget(state, node)
  // Children can mount before their parent runs its layout effect.
  let before = state.entries.findIndex((e) =>
    node.contains(e.node) || (e.opener && node.contains(e.opener))
  )
  if (before < 0) state.entries.push(entry)
  else state.entries.splice(before, 0, entry)
  return () => {
    state.entries = state.entries.filter((e) => e != entry)
  }
}
