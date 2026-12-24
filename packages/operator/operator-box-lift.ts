/**
 * The side-car held clear of the Operator's box from the first frame. On a
 * phone the box keeps the window's foot and the side-car stands over it,
 * lifted by the box's height (`--talk-box`, read by pages.css
 * `--sidecar-lift`). A script written right after the box watches its size:
 * a ResizeObserver started while the page parses reports before the first
 * paint, so the side-car is drawn in its place, never 80px low and then
 * lifted once the page's own scripts come. That first height is written in
 * the observer's answer. Each later one is written in the next frame: the
 * lift sets the room an open pane has, and a friend's conversation in it is
 * watched too (@yaks/ux/anchored) and stands no deeper in the page than the
 * box, so resizing it in the answer leaves its notice undelivered, which the
 * browser reports as a ResizeObserver loop.
 *
 * @module
 */

// Keep this source literal. It runs in the page and has no access to any
// helpers introduced by the Worker's bundler.
let LIFT = `(root, browser) => {
  let box = root.querySelector('.Talk_Box')
  let key = Symbol.for('yaks.operator.lift')
  if (!box || box[key] || !browser.ResizeObserver) return
  let doc = root.ownerDocument
  let html = doc.documentElement.style
  let gone = new AbortController()
  let lifted = false, frame = null
  let lift = () => {
    if (box.isConnected) {
      lifted = true
      html.setProperty('--talk-box', box.offsetHeight + 'px')
      return
    }
    seen.disconnect()
    gone.abort()
    if (frame != null) browser.cancelAnimationFrame(frame)
    frame = null
    delete box[key]
    html.removeProperty('--talk-box')
  }
  let seen = box[key] = new browser.ResizeObserver(() => {
    if (!lifted) return lift()
    frame ??= browser.requestAnimationFrame(() => {
      frame = null
      lift()
    })
  })
  seen.observe(box)
  // A page swapped in place (@yaks/ui/navigate) that took the box away.
  doc.addEventListener('yak-page', lift, { signal: gone.signal })
}`

/** The script stands immediately after its box's root. */
export let liftScript = (): string =>
  `(${LIFT})(document.currentScript.previousElementSibling,window)`

/** The service worker supplies the same to its scriptless pictures. */
export let keptLiftScript = (): string =>
  `document.addEventListener('DOMContentLoaded', () => {
    for (let root of document.querySelectorAll('[data-ask]')) {
      (${LIFT})(root, window)
    }
  }, { once: true })`
