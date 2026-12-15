// A motion token's value on `el` (derived.css): milliseconds for a time, or
// the easing as written. A page that does not wear the kit has none.
let token = (el: Element, name: string) =>
  el.ownerDocument.defaultView?.getComputedStyle(el).getPropertyValue(name)
    .trim() ?? ''

let ms = (said: string) =>
  said.endsWith('ms') ? parseFloat(said) : parseFloat(said) * 1000

/** Reveal a newly drawn view from the right within its layout bounds, on
 * the kit's motion tokens. A reader who asked for less motion sees it at once. */
export let slideIn = (view: Element | null | undefined): void => {
  let win = view?.ownerDocument.defaultView
  if (
    !view?.animate ||
    win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return
  }
  view.animate(
    [{ clipPath: 'inset(0 0 0 min(2rem, 8%))', opacity: .65 }, {
      clipPath: 'inset(0)',
      opacity: 1,
    }],
    {
      duration: ms(token(view, '--motion')) || 200,
      easing: token(view, '--ease-out') || 'ease-out',
    },
  )
}

let ARRIVING = '#yak-slide:'

/** Carry the entering animation across a document navigation. */
export let slideAddress = (to: URL): URL => {
  let address = new URL(to)
  address.hash = ARRIVING + to.hash.slice(1)
  return address
}

/** Animate an arriving document and restore its ordinary fragment. */
export let slideArrival = (doc: Document, content: string): void => {
  let win = doc.defaultView
  if (!win?.location.hash.startsWith(ARRIVING)) return
  let anchor = win.location.hash.slice(ARRIVING.length)
  if (anchor) win.location.replace('#' + anchor)
  else {win.history.replaceState(
      win.history.state,
      '',
      win.location.pathname + win.location.search,
    )}
  let view = anchor && doc.getElementById(anchor) || doc.querySelector(content)
  slideIn(view)
}
