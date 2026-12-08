/**
 * An app page's first paint waits for its stylesheets.
 *
 * A browser holds a page's first paint only for the stylesheets its parser
 * met in the head. An app that links its sheets from its script (the kit,
 * `@yaks/ui/stock`) adds them after the page has parsed, when nothing can
 * hold the paint any more, so the page paints undressed and then moves. A
 * page's load is the time to its final layout, and a page that moves after
 * its first paint is worse than one that paints later (M-120).
 *
 * So an app page is kept out of sight from its start until it has parsed and
 * no stylesheet in it is still loading, for a frame after its scripts started
 * (the sheets they link as they start, after a first `await`, come in it),
 * and never longer than `LONGEST`: a sheet that never arrives costs the page
 * its look, not its content.
 *
 * It runs inline at the page's start, before its first frame, and hides the
 * page through its root's own style, which a page's Content-Security-Policy
 * leaves to scripts it admits.
 *
 * @module
 */

export let holdProgram: string = `(() => {
  let LONGEST = 3000
  let doc = document
  let root = doc.documentElement
  if (!root?.style || !window.MutationObserver) return
  let style = root.style
  let was = style.getPropertyValue('visibility')
  style.setProperty('visibility', 'hidden', 'important')
  let sheets = () => doc.querySelectorAll('link[rel~=stylesheet i][href]:not([rel~=alternate i], [disabled])')
  // A sheet in before this ran (one the parser held for) said so already.
  let done = new WeakSet([...sheets()].filter((link) => link.sheet))
  let pending = () => [...sheets()].some((link) => !done.has(link))
  let shown = false
  let show = () => {
    if (shown) return
    shown = true
    clearTimeout(longest)
    watch.disconnect()
    for (let type of ['load', 'error']) doc.removeEventListener(type, heard, true)
    if (was) style.setProperty('visibility', was)
    else style.removeProperty('visibility')
  }
  let longest = setTimeout(show, LONGEST)
  // Its scripts have started once it has parsed and run its deferred ones.
  let started = false
  let check = () => {
    if (shown || !started || pending()) return
    requestAnimationFrame(() => setTimeout(() => pending() || show(), 0))
  }
  let heard = (event) => {
    if (event.target?.localName == 'link') done.add(event.target)
    check()
  }
  for (let type of ['load', 'error']) doc.addEventListener(type, heard, true)
  let watch = new window.MutationObserver(check)
  watch.observe(doc, { childList: true, subtree: true })
  doc.addEventListener('DOMContentLoaded', () => {
    started = true
    check()
  }, { once: true })
})()`
