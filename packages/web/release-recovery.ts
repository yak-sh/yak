import { PAGE } from '@yaks/ui/navigate'
import { BLANK_RETRY } from './opening.ts'
import { RECOVER, SCROLL } from './picture.ts'
import { releaseScript } from './release-assets.ts'

// Runs before the first modulepreload, including on pages whose modules all
// failed. The kept-page worker can paint the old view while the new one loads.
export let recoveryProgram: string =
  `(pattern, recover, scroll, page, retry) => {
  if (top != self || window[Symbol.for(recover)]) return
  window[Symbol.for(recover)] = true
  let storage = 'yak-release-recovery'
  let path = () => location.pathname + location.search + location.hash
  let saved
  try {
    saved = JSON.parse(sessionStorage.getItem(storage))
    sessionStorage.removeItem(storage)
  } catch {}
  let panes = () => document.querySelectorAll('html, [' + scroll + '][id]')
  let restore = () => {
    if (saved?.at != path()) return
    for (let pane of panes()) {
      let top = saved.panes.find(([id]) => id == pane.id)?.[1]
      if (top != null) pane.scrollTop = top == 'end' ? pane.scrollHeight : top
    }
  }
  if (saved?.at == path()) {
    let placed = () => requestAnimationFrame(restore)
    addEventListener('load', placed, { once: true })
    document.addEventListener(page, placed, { once: true })
  }
  let moving = false
  let checked = new Set()
  let named = new RegExp(pattern)
  let sheet = /^\\/_yak\\/[\\w-]+\\.[a-f0-9]{10}\\.css$/
  let left = false
  addEventListener('pagehide', () => { left = true })
  addEventListener('pageshow', () => { left = false })
  let missing = async (file, event) => {
    if (!file || moving || saved?.at == path()) return
    let url = new URL(file, location.href)
    if (url.origin != location.origin || checked.has(url.href)) return
    let load = event && window[Symbol.for('yaks.resource-load')]?.(event, url.href)
    let timing = load?.timing
    // An initial fetch with no response can have failed before it left the
    // browser. A fresh answer lets the same recovery restore its dependency.
    let startup = document.readyState != 'complete' && load?.pagehideAt === null &&
      (load.online === false || timing?.responseStatus === 0 && !timing.requestStart && !timing.responseStart)
    if (!named.test(url.pathname) && !(startup && sheet.test(url.pathname))) return
    if (left || load?.passing && !startup) return
    checked.add(url.href)
    let at = path()
    if (navigator.onLine === false) {
      await new Promise((done) => addEventListener('online', done, { once: true }))
    }
    if (left || moving || path() != at) return
    // A probe with no answer is the connection, which also explains the file
    // that failed: there is nothing to recover, and nothing broke.
    let found = await fetch(url.href, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5000) })
      .catch(() => null)
    if (!found || left || moving || path() != at) return
    if (found.status != 404 && found.status != 410 && !(startup && found.ok)) return
    let address = location.pathname + location.search
    if (sessionStorage.getItem(retry) == address) return
    sessionStorage.setItem(retry, address)
    moving = true
    if (document.readyState == 'loading') {
      await new Promise((done) => document.addEventListener('readystatechange', done, { once: true }))
    }
    let held = []
    document.dispatchEvent(new CustomEvent(recover, { detail: { waitUntil: (work) => held.push(work) } }))
    await Promise.allSettled(held)
    if (left || path() != at) return
    let positions = [...panes()].map((pane) => [
      pane.id,
      pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop <= 2
        ? 'end' : pane.scrollTop,
    ])
    sessionStorage.setItem(storage, JSON.stringify({ at, panes: positions }))
    sessionStorage.setItem('yak-reload', 'assets')
    location.reload()
  }
  let check = (file, event) => missing(file, event).catch((error) => {
    if (!left && navigator.onLine !== false) window.reportError?.(error)
  })
  addEventListener('error', (event) => {
    let { target } = event
    if (target?.tagName == 'SCRIPT') void check(target.src, event)
    if (target?.tagName == 'LINK' && /^(modulepreload|stylesheet)$/.test(target.rel)) void check(target.href, event)
  }, true)
  addEventListener('unhandledrejection', ({ reason }) => {
    if (!(reason instanceof TypeError) || !/import|module/i.test(reason.message)) return
    for (let url of reason.message.match(/https?:\\/\\/[^\\s"'<>]+/g) ?? []) void check(url)
  })
}`

/** Inline recovery for pages that load content-addressed platform modules. */
export let releaseRecovery = (program = recoveryProgram): string =>
  `<script data-yak-release-recovery>(${program})(${
    [releaseScript.source, RECOVER, SCROLL, PAGE, BLANK_RETRY].map((v) =>
      JSON.stringify(v)
    )
      .join(',')
  })</script>`
