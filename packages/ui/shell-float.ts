/**
 * The room a floating bar takes over its page (`Shell-float`, Shell.css). At
 * a phone's width the bar lies over the body, which runs the window's whole
 * height under it and keeps its first line clear of the bar by the bar's
 * height, `--shell-bar` on the page's root. A script written right after the
 * bar watches its size: a ResizeObserver started while the page parses
 * reports before the first paint, so a bar that wraps to a second line never
 * covers the page's head for a frame. Without the script the body keeps room
 * for a bar of one line.
 *
 * @module
 */

// Keep this source literal. It runs in the page and has no access to any
// helpers introduced by a bundler.
let ROOM = `(bar, browser) => {
  let key = Symbol.for('yaks.ui.shell.float')
  if (!bar || bar[key] || !browser.ResizeObserver) return
  let doc = bar.ownerDocument
  let room = () =>
    doc.documentElement.style.setProperty('--shell-bar', bar.offsetHeight + 'px')
  let seen = bar[key] = new browser.ResizeObserver(room)
  seen.observe(bar)
  // A page swapped in place (@yaks/ui/navigate) can change what the bar holds.
  doc.addEventListener('yak-page', room)
}`

/** The script stands immediately after the bar. */
export let floatScript = (): string =>
  `(${ROOM})(document.currentScript.previousElementSibling,window)`
