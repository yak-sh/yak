/**
 * A kept page: what a page looked like when its person last saw it, drawn
 * at once when they open it again, before the network answers, and replaced
 * by the page itself as soon as it does.
 *
 * A **snapshot** is a page's document as the person last saw it, taken by
 * the page (`@yaks/web/keep`): what showed and a screen either side of it, and
 * the rules of its sheets that it uses. A **picture** is a snapshot made safe to
 * show again (`picture`): it has no scripts, and its frames are empty, so no
 * code from the release that drew it starts, and it says it is kept: `data-kept` on
 * its root and a status line, never passing for the page as it is now. The
 * worker supplies its scripts to prepare the layout and restore scroll,
 * and its bootstrap (`BOOT`), which fetches the current page and writes it
 * over the picture in place. The page's scripts then run once, as on any load.
 *
 * A **shell** is the picture of the frame a site's pages share, for an
 * address with no picture of its own: the last page left, with what is its
 * own (`OWN`: its title, its body) left empty. It is drawn the same way, and
 * replaced the same way.
 *
 * @module
 */

/** The attribute a picture's root wears, saying when it was taken. */
export let KEPT = 'data-kept'

/** The attribute on each part of a page that is its own, rather than the
 * frame it shares with the site's other pages: what a shell leaves empty. */
export let OWN = 'data-kept-own'

/** The attribute a shell's root wears beside `KEPT`. */
export let SHELL = 'data-kept-shell'

/** A document part that is read live and must never be kept in a picture. */
export let LIVE = 'data-kept-live'

/** Other classes the picture's preparation can apply before its first paint.
 * Their rules belong in the picture even where the classes are absent. */
export let CLASSES = 'data-kept-classes'

/** The version of the site that drew a page, in markup and response headers. */
export let BUILD = 'data-kept-build'
export let BUILD_HEADER = 'x-yak-page-build'

/** Overlays that are absent from a picture, and menus that start folded. */
export let OVERLAYS = 'dialog, [popover], [role=menu]'
export let FOLDS = 'details[data-menu], details.Menu_Fold'

/** A pane's starting scroll position in a picture, in pixels or at its end. */
export let SCROLL = 'data-kept-scroll'

/** The page is reloading onto new code. Keep its current picture first. */
export let RECOVER = 'yak-recover'

/** The attribute on a part of a page that moves by itself (@yaks/ui
 * `MOVES`): a picture shows it as it stood when taken. */
export { MOVES } from '@yaks/ui/interaction'

/** The attribute on each of two parts of a page that take turns, one shown
 * and the other inert behind it (Home and its signed-in view,
 * @yaks/web/ready): while inert, it is no part of a picture, and its changes
 * are no change. */
export let TURNS = 'data-kept-turns'

/** The header the bootstrap's fetch carries, which a service worker may
 * answer with the page it already asked the network for (`@yaks/web/worker`). */
export let FRESH = 'x-yak-fresh'
export let FRESH_WAIT = 'x-yak-fresh-wait'
export let FRESH_URL = 'x-yak-fresh-url'

/** The header on the bootstrap's fetch of each file its page waits on before
 * it can paint, which a service worker asks the network for beside its kept
 * copy, as it does a page's own sheet (`@yaks/web/worker`): a phone's Cache
 * Storage can take a second to answer, and the picture stays until they are
 * in. */
export let HELD_FILE = 'x-yak-held'

/** What a picture's bootstrap sends its worker to have the next open of its
 * page come from the network (`@yaks/web/worker`). */
export let NETWORK = 'network'

/** What a picture's bootstrap sends its worker with the build of the page it
 * got, which a worker that never saw the request learns from
 * (`@yaks/web/worker`). */
export let LEARN = 'built'

/** When to show that a picture is waiting on a slow page, and how long the
 * page written over it may take to finish parsing. */
export let LATE = 6_000
export let WRITTEN = 8_000

/** How long a picture stays on screen over the page written in its place,
 * at most, while that page's fonts, images and modules come in: well within
 * the four seconds a browser gives a view transition's change. */
export let HELD = 1_000

/** What a picture's bootstrap says, beside the open timing (`opening`): the
 * door it reports a picture that fell back to (@yaks/tracker/report).
 * A `live` shell sends authorization redirects and refusals through the
 * browser's network navigation. */
export type Boot = {
  opening?: string
  door?: string
  live?: boolean
}

// The bootstrap, written as the script it runs, since a bundler's helpers
// would not come along with a function's own text. It asks for the page as
// it is now, and writes it over the picture once both are in. A picture
// that cannot be had offline stays, marked as kept. A request that got no
// answer (Safari's "Load failed" when a phone's connection drops or the
// person leaves) is no failure of ours, as for any of a page's fetches
// (@yaks/tracker/page): the page loads from the network once, unreported.
// Any other way it cannot be replaced (an answer that is no page, a throw)
// reports why and loads the page from the network, once. While the original request
// is still running, the person can keep waiting or ask to reload.
let boot = ({ opening, door, live = false }: Boot = {}) =>
  `(() => {
  let opened = null
  try { opened = ${opening ?? 'null'} } catch {}
  let began = performance.now()
  let root = document.documentElement
  let shell = root.hasAttribute('${SHELL}')
  let stage
  // Each stage and when it began, in ms since the page was asked for, and
  // each time the page was hidden or shown: what a report says beside why.
  let trail = []
  let mark = (what) => trail.push(what + ' ' + Math.round(performance.now() - began))
  let step = (now) => {
    stage = now
    mark(now)
    try { opened?.step?.(now) } catch {}
  }
  step('asked')
  let settled = false
  let door = ${JSON.stringify(door ?? null)}
  let tell = (why) => {
    if (!door) return
    try {
      let body = JSON.stringify({
        message: 'A kept ' + (shell ? 'shell' : 'picture') + ' fell back to the network: ' + why,
        stack: location.href + ' (kept ' + (shell ? 'shell' : 'picture') + ', ' + stage + ')',
        page: location.href,
        cause: trail.join(', ') + ', now ' + Math.round(performance.now() - began) +
          ' ' + document.visibilityState,
        mechanism: 'catch',
      })
      if (!navigator.sendBeacon?.(door, new Blob([body], { type: 'application/json' }))) {
        fetch(door, { method: 'POST', body, keepalive: true }).catch(() => {})
      }
    } catch {}
  }
  let reload = () => {
    let gone = false
    let again = () => gone || (gone = true, location.reload())
    let worker = navigator.serviceWorker?.controller
    if (!worker) return again()
    let line = new MessageChannel()
    line.port1.onmessage = again
    worker.postMessage({ '${NETWORK}': location.href }, [line.port2])
    setTimeout(again, 1000)
  }
  let network = (why, to) => {
    if (settled) return
    settled = true
    clearTimeout(late)
    if (why) tell(why)
    if (to) location.replace(to)
    else reload()
  }
  let status = () => document.querySelector('[data-kept-status]')
  let late = setTimeout(() => {
    let said = status()
    if (settled || !said) return
    let again = document.createElement('button')
    again.type = 'button'
    again.textContent = 'Reload'
    again.style.pointerEvents = 'auto'
    again.onclick = () => network('reload requested while ' + stage)
    said.replaceChildren('This is taking longer than usual. ', again)
  }, ${LATE})
  let offline = () => {
    if (shell) return network()
    settled = true
    clearTimeout(late)
    opened?.offline()
    let at = new Date(Number(root.getAttribute('${KEPT}')))
    let said = status()
    if (said) said.textContent = 'Offline. This is how it looked at ' +
      at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '.'
  }
  let lost = () => navigator.onLine === false ? offline() : network()
  // The page just written as it first paints: parsed and its modules run,
  // which its readiness says only once DOMContentLoaded fires (it is
  // already interactive while they run), then the fonts its layout asks
  // for and its eager images loaded.
  let drawn = async () => {
    await new Promise((ready) =>
      document.addEventListener('DOMContentLoaded', ready, { once: true }))
    void document.body?.offsetWidth
    await Promise.all([
      document.fonts?.ready,
      ...[...document.images]
        .filter((image) => image.loading != 'lazy' && !image.complete)
        .map((image) => image.decode().catch(() => {})),
    ])
  }
  // A same-origin request goes past a stopped worker to the network (the
  // routes of @yaks/web/worker). The browser drew this picture from the
  // cache without the worker, so the worker holds no request for it, and
  // starting it can take longer than the page. It is woken meanwhile for the
  // files the page asks for next, and told the build the page came from.
  let worker = navigator.serviceWorker?.controller
  try { worker?.postMessage({}) } catch {}
  fetch(location.href, {
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { accept: 'text/html', '${FRESH}': '1' },
  }).then((r) => {
    step('read')
    let build = r.headers.get('${BUILD_HEADER}')
    try { if (build) worker?.postMessage({ '${LEARN}': build }) } catch {}
    let wait = r.headers.get('${FRESH_WAIT}')
    // The server's own time on it, beside the wait: the gateway's or the
    // front's, whichever held it longer (Server-Timing).
    let own = [...(r.headers.get('server-timing') || '')
      .matchAll(/(?:^|,)\\s*(?:gateway|front);dur=([\\d.]+)/g)].map((m) => Number(m[1]))
    try {
      opened?.waited(wait == null ? performance.now() - began : Number(wait),
        own.length ? Math.max(...own) : undefined, r.headers.get('cf-ray'))
    } catch {}
    let page = (r.headers.get('content-type') || '').includes('text/html')
    ${
    live
      ? `if ([401, 403, 404].includes(r.status) || r.ok && !page) {
      void r.body?.cancel()
      return network()
    }`
      : ''
  }
    if (!r.ok || !page) {
      return network('answered ' + r.status)
    }
    let url = r.headers.get('${FRESH_URL}') || r.url
    ${
    live
      ? `if (url) {
      let next = new URL(url)
      if (next.pathname != location.pathname || next.search != location.search ||
        next.origin != location.origin) {
        void r.body?.cancel()
        return network(undefined, url)
      }
    }`
      : ''
  }
    return r.text().then(async (html) => {
      if (!html.trim()) return network('answered with an empty page')
      // What the page waits on before it can paint, its sheets, the
      // scripts its head runs in order and those holding its paint, asked
      // for first, so the picture stays until the page can take its place,
      // never a blank page between.
      step('files')
      let head = html.slice(0, html.search(/<body[\\s>]/i))
      let held = [...head.matchAll(/<(link|script)\\b[^>]*>/gi)]
        .map(([tag]) => tag)
        .filter((tag) => /rel=["']?stylesheet/i.test(tag) ||
          (/^<script/i.test(tag) && (/\\bblocking=["']?render/i.test(tag) ||
            !/\\b(type=["']?module|defer|async)\\b/i.test(tag))))
        .map((tag) => /\\b(?:href|src)=["']?([^"' >]+)/i.exec(tag)?.[1])
        .filter(Boolean)
        .map((at) => new URL(at, url || location.href))
        .filter((at) => at.origin == location.origin)
      let had = await Promise.all(held.map(async (at) => {
        let file = await fetch(at.href, { headers: { '${HELD_FILE}': '1' } })
          .catch(() => null)
        if (!file) return false
        if (!file.ok) {
          await file.body?.cancel()
          throw new Error('A file the page needs answered ' + file.status + ' at ' + at.pathname)
        }
        return file.blob().then(() => true, () => false)
      }))
      if (had.includes(false)) return lost()
      if (settled) return
      ${
    live ? '' : `if (url && url != location.href) {
        history.replaceState(history.state, '', url)
      }`
  }
      step('parsed')
      if (document.readyState == 'loading') {
        await new Promise((ready) =>
          document.addEventListener('DOMContentLoaded', ready, { once: true }))
      }
      // The open timing's frame, but never longer than a second of it.
      step('frame')
      if (document.visibilityState != 'hidden' && opened?.frame) {
        await Promise.race([opened.frame, new Promise((on) => setTimeout(on, 1000))])
      }
      if (settled) return
      step('written')
      try { opened?.swapping() } catch {}
      settled = true
      clearTimeout(late)
      let write = () => {
        document.open()
        document.write(html)
        document.close()
        // The page written over the picture finishes parsing, or comes
        // again from the network. A phone stops parsing a page it hides
        // (locked, or another app in front) and runs its timers late, so
        // the wait counts only while the page is seen: a wait the page was
        // hidden for starts over.
        let hid = document.visibilityState == 'hidden'
        try {
          document.addEventListener('visibilitychange', () => {
            mark(document.visibilityState)
            if (document.visibilityState == 'hidden') hid = true
          })
        } catch {}
        let wait = () => setTimeout(() => {
          if (document.readyState != 'loading') return
          if (hid || document.visibilityState == 'hidden') {
            hid = document.visibilityState == 'hidden'
            return wait()
          }
          tell('written page still loading after ${WRITTEN} ms')
          reload()
        }, ${WRITTEN})
        wait()
      }
      // A written page paints at once, before its modules have run and
      // its fonts and images are in, where a navigation would hold its
      // first paint for them. A view transition holds the picture on screen
      // until they are, never longer than ${HELD} ms, and the page takes its
      // place at once, with no fade.
      if (document.visibilityState == 'hidden' || !document.startViewTransition) {
        return write()
      }
      let swap = document.startViewTransition(() => {
        write()
        return Promise.race([drawn(), new Promise((on) => setTimeout(on, ${HELD}))])
      })
      swap.ready.then(() => {
        for (let motion of document.getAnimations()) {
          if (motion.effect?.pseudoElement?.startsWith('::view-transition')) motion.finish()
        }
      }, () => {})
    }, lost)
  }, lost).catch((e) => network('threw ' + ((e && e.message) || e)))
})()`
export let BOOT: string = boot()

// What a picture says while the page is asked for, over everything.
let status = (said: string) =>
  `<p role="status" data-kept-status style="position:fixed;z-index:2147483647;top:calc(env(safe-area-inset-top) + 8px);left:50%;transform:translateX(-50%);margin:0;padding:4px 12px;border-radius:999px;background:rgba(0,0,0,.72);color:#fff;font:13px/1.5 system-ui,sans-serif;pointer-events:none">${said}</p>`

// A script, whole: what it says is most of a page's bytes (the rows it was
// drawn from, its own code), and none of it runs in a picture.
let SCRIPT = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi
let AHEAD = /<link\b[^>]*\brel=(["'])(?:modulepreload|prefetch)\1[^>]*>/gi
let FRAME_SRC = /(<iframe\b[^>]*?\s)src(\s*=)/gi

/** What sets each pane marked `SCROLL` to where it starts, as source, run
 * at the end of a page's markup: a picture's, and a page's own, so a pane
 * that starts at its end (a conversation) paints there rather than at its
 * top and moved after. Its styles are in before this classic script reads
 * the layout. */
export let SCROLLING = `(() => {
  let anchor
  try { anchor = document.getElementById(decodeURIComponent(location.hash.slice(1))) }
  catch { /* a malformed fragment names no target */ }
  if (anchor?.closest('[hidden]')) anchor = null
  for (let pane of document.querySelectorAll('[${SCROLL}]')) {
    if (anchor && pane.contains(anchor)) continue
    let at = pane.getAttribute('${SCROLL}')
    // A new pane starts at zero. Setting even that offset forces layout.
    let offset = at == 'end' ? pane.scrollHeight : Number(at)
    if (offset) pane.scrollTop = offset
  }
  if (anchor?.id.startsWith('row-')) anchor.scrollIntoView({ block: 'center' })
})()`

/**
 * The picture of `snapshot`, taken at `at` (milliseconds since the epoch):
 * its scripts gone, its frames empty, its root marked kept, its status line
 * saying it is updating, and its bootstrap first in its head. A `shell`'s
 * root says so, and its status line that the page is opening.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let kept = picture(
 *   '<!doctype html><html lang="en"><head><script type="module" src="/a.js"></script></head>' +
 *     '<body class="Shell"><iframe src="/app/"></iframe><script>go()</script></body></html>',
 *   1700000000000,
 * )
 * assertEquals(kept.includes('<html data-kept="1700000000000" lang="en">'), true)
 * assertEquals(kept.includes('/a.js') || kept.includes('go()'), false)
 * assertEquals(kept.includes('<iframe data-kept-src="/app/">'), true)
 * assertEquals(kept.includes('<body class="Shell"><p role="status" data-kept-status'), true)
 * assertEquals(kept.indexOf('<script>(() =>') > kept.indexOf('<head>'), true)
 * ```
 */
export let picture = (
  snapshot: string,
  at: number,
  { shell = false, fromServer = false, prepare, ...said }:
    & Boot
    & { shell?: boolean; fromServer?: boolean; prepare?: string } = {},
): string =>
  snapshot
    .replace(SCRIPT, '')
    .replace(AHEAD, '')
    .replace(FRAME_SRC, '$1data-kept-src$2')
    .replace(/<html\b/i, `<html ${KEPT}="${at}"${shell ? ` ${SHELL}` : ''}`)
    .replace(
      /<body\b[^>]*>/i,
      (body) => body + status(shell ? 'Opening…' : 'Updating…'),
    )
    .replace(
      /<\/body\s*>/i,
      (body) => {
        // Restore the layout before scrolling measures the panes. Only the
        // site's worker supplies this script, never an earlier page.
        let layout = prepare && snapshot.includes(CLASSES)
          ? `<script>${prepare}</script>`
          : ''
        let scroll = snapshot.includes(SCROLL)
          ? `<script>${SCROLLING}</script>`
          : ''
        return layout + scroll + body
      },
    )
    .replace(
      /<head\b[^>]*>/i,
      (head) =>
        head + (fromServer
          ? `<style>${OVERLAYS}, :is(${FOLDS}) > :not(summary){display:none!important}</style>`
          : '') +
        `<script>${boot(said)}</script>`,
    )
