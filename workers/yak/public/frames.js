/** Keep where each preview's page has gone on its frame (`data-at`), and Open
 * at the shown one's, including frames drawn later. A screen shows one
 * side-car: while a frame whose app drew its own (packages/platform/edit.js)
 * is on screen, the page's own (`#sidecar`) is put away, as the app's holds
 * the yak, the friends, the gift, the Operator's chat and edit mode.
 * @param {Window} win
 * @param {Document} document
 * @param {AbortSignal} [signal]
 */
export function frames(win, document, signal) {
  let all = () => [...document.querySelectorAll('iframe[data-frame]')]
  let origin = (frame) => new URL(frame.getAttribute('src')).origin
  let opened = () => {
    for (let app of document.querySelectorAll('[data-app]')) {
      let which = app.querySelector('[name=preview]:checked')?.value
      let frame = app.querySelector(
        which ? 'iframe[data-frame="' + which + '"]' : 'iframe[data-frame]',
      )
      let open = app.querySelector('[data-open]')
      if (open && frame?.dataset.at) open.href = frame.dataset.at
    }
  }
  // Draft shells are sandboxed to an opaque origin; their window and reported
  // URL still belong to the configured app, while live reports prove origin too.
  let ask = (frame) => {
    let to = frame.dataset.frame == 'draft' ? '*' : origin(frame)
    frame.contentWindow?.postMessage({ 'yak-location': true }, to)
    frame.contentWindow?.postMessage({ 'yak-sidecar': true }, to)
  }
  let sender = (event) =>
    all().find((f) =>
      event.source == f.contentWindow &&
      (event.origin == origin(f) ||
        (f.dataset.frame == 'draft' && event.origin == 'null'))
    )
  let shown = (frame) =>
    frame.checkVisibility?.() ?? frame.getClientRects().length > 0
  let car = () => document.getElementById('sidecar')
  let sole = () => {
    let page = car()
    if (!page) return
    page.hidden = all().some((f) => 'sidecar' in f.dataset && shown(f))
  }
  win.addEventListener('message', (event) => {
    let frame = sender(event)
    if (!frame) return
    if (event.data?.['yak-sidecar'] === true) {
      frame.dataset.sidecar = ''
      return sole()
    }
    let href = event.data?.['yak-location']
    if (typeof href != 'string' || !URL.canParse(href)) return
    if (new URL(href).origin != origin(frame)) return
    frame.dataset.at = href
    opened()
  }, { signal })
  document.addEventListener('load', (event) => {
    if (event.target?.matches?.('iframe[data-frame]')) ask(event.target)
  }, { capture: true, signal })
  document.addEventListener('change', (event) => {
    if (event.target?.matches?.('[name=preview]')) opened()
    sole()
  }, { signal })
  win.addEventListener('hashchange', sole, { signal })
  document.addEventListener('yak-canvas-changed', sole, { signal })
  signal?.addEventListener('abort', () => {
    let page = car()
    if (page) page.hidden = false
  })
  all().forEach(ask)
  opened()
  return opened
}
