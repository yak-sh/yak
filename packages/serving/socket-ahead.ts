/**
 * An app page's store socket, opened while its scripts are still loading.
 *
 * A page that keeps its own graph (@yaks/client) opens a socket only once its
 * scripts have arrived and run, and its first rows wait for the handshake
 * after that. A page that says `<link rel="preconnect" href="api/ws">` has the
 * socket opened as soon as that line is parsed, and the client takes it
 * (@yaks/sync `ahead`) in place of making its own. Only a page that says so
 * gets one: a socket wakes the app's store, which most pages never watch.
 *
 * One nobody has taken within `UNTAKEN` is closed.
 *
 * It runs inline at the page's start, before the line is parsed, so it watches
 * for it until the page has parsed.
 *
 * @module
 */

export let socketAhead: string = `(() => {
  let UNTAKEN = 30000
  let doc = document
  if (!window.WebSocket || !window.MutationObserver) return
  let found = false
  let find = () => {
    let link = !found &&
      doc.querySelector('link[rel~=preconnect i][href$="api/ws"]')
    if (!link) return
    found = true
    watch.disconnect()
    let url = new URL(link.getAttribute('href'), doc.baseURI)
    if (url.host != location.host) return
    let at = url.href.replace(/^http/, 'ws')
    let held = window[Symbol.for('yaks.sockets')] ??= new Map()
    let socket = new WebSocket(at)
    held.set(at, socket)
    setTimeout(() => {
      if (held.get(at) != socket) return
      held.delete(at)
      socket.close()
    }, UNTAKEN)
  }
  let watch = new window.MutationObserver(find)
  watch.observe(doc, { childList: true, subtree: true })
  doc.addEventListener('DOMContentLoaded', () => {
    find()
    watch.disconnect()
  }, { once: true })
  find()
})()`
