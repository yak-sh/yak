import { NAVIGATION_DETAILS } from '@yaks/timing/interaction'
import { MOVES } from '@yaks/ui/interaction'
import { RAY_TIMING } from '@yaks/trace/browser'

let HEAD_START = 'yak-head-start'

/** First script in a platform document, before other scripts or styles. */
export let openHeadStart =
  `<script data-yak-head-start>performance.mark('${HEAD_START}')</script>`

let PUSH_OPEN = '_yak_open'

/** The visible page still opening or whose primary content failed to arrive. */
export let visibleOpening =
  ':is([data-operator-opening], [data-updates-unavailable]):not([hidden], [hidden] *)'

export let pushAddress = (address: string): string => {
  let url = new URL(address)
  url.searchParams.set(PUSH_OPEN, 'push')
  return url.href
}

export let plainAddress = (address: string): string => {
  let url = new URL(address)
  if (url.searchParams.get(PUSH_OPEN) != 'push') return address
  url.searchParams.delete(PUSH_OPEN)
  return url.href
}

/** What is still coming on a page: an Operator conversation or a person's
 * lists that will be drawn into the place held for them. A page holding one
 * in sight has not reached its final layout. */
export let stillComing =
  ':is([data-operator-opening], [data-operator-lists]):not([hidden], [hidden] *)'

/**
 * Watch a page's layout from `from` (a frame it drew) until it holds still,
 * then call `done({ settled, moves })`: when its layout last changed (`from`
 * where it never did) and each move, `{ at, what, by }`, at most five of
 * them, with `moved` saying how many there were.
 *
 * Its elements are read breadth first, a few hundred and a few levels deep,
 * each named by its path of tag and first class, so a part drawn again (a
 * page swapped in place) is still the same part. An element moved where it
 * moved both in the window and in the content it scrolls with, by two
 * pixels or more across or down, or in width: a page scrolled for the person
 * or a conversation's lines streaming in under a pinned box moves nothing
 * they see, and a part filling in its own reserved place moves nothing. Of
 * a part that moved, what moved inside it with it is not counted again. A
 * part that moves by itself (`MOVES`: the sky's birds flying every frame) is
 * no layout, and neither its moves nor its changes are watched. Nor is a
 * part an animation moves, its own or a part's around it, at any look that
 * found it animating, before or after: where it ends is the animation's.
 * A part's box is what of it shows inside the parts that clip it (overflow
 * or paint containment): a part far wider than the window moves its hidden
 * edges by pixels when what it is laid out from changes by a fraction of one,
 * and a part in a box of no height shows nothing. Neither is anything a
 * person sees.
 *
 * It holds still once nothing changed for `QUIET` ms and nothing is still
 * coming (`stillComing`), or after `LONGEST`; the person's own input, or the
 * page going out of sight, ends it at once: what follows is theirs. Returns
 * a function that ends it now (a page left).
 */
export let settleProgram: string = `(from, done) => {
  let QUIET = 1000
  let LONGEST = 15000
  let MOST = 400
  let DEEP = 8
  let MOVE = 2
  let doc = document
  if (!window.MutationObserver || !doc.body || !doc.body.getBoundingClientRect) {
    done({ settled: from, moves: [], moved: 0 })
    return () => {}
  }
  let skip = /^(script|style|template|link|meta|noscript)$/
  let itself = '[${MOVES}]'
  // A change only a part that moves by itself made (@yaks/ui/interaction
  // \`moving\`): showing or hiding one is still a change around it.
  let moving = (r) => {
    let at = r.target.nodeType == 1 ? r.target : r.target.parentElement
    if (r.type == 'attributes' && /^(hidden|inert|open)$/.test(r.attributeName)) at = at?.parentElement
    return !!at?.closest(itself)
  }
  let named = (el) => {
    let first = (el.getAttribute('class') ?? '').trim().split(/\\s+/)[0]
    return el.localName + (first ? '.' + first : '')
  }
  // Whether a part cuts off what overflows it.
  let style = window.getComputedStyle
  let clips = (el) => {
    let s = style?.(el)
    return !!s && (s.overflowX != 'visible' || s.overflowY != 'visible' ||
      /paint|strict|content/.test(s.contain ?? ''))
  }
  // A box, [left, top, right, bottom], cut to what shows inside \`clip\`.
  let cut = (r, clip) => [
    Math.max(r.left, clip[0]),
    Math.max(r.top, clip[1]),
    Math.min(r.left + r.width, clip[2]),
    Math.min(r.top + r.height, clip[3]),
  ]
  let shape = () => {
    let seen = new Map()
    let level = [[doc.body, '', [-Infinity, -Infinity, Infinity, Infinity], false]]
    for (let depth = 0; depth < DEEP && level.length && seen.size < MOST; depth++) {
      let next = []
      for (let [el, path, clip, carried] of level) {
        let counts = {}
        for (let kid of el.children) {
          if (seen.size >= MOST) break
          if (skip.test(kid.localName) || kid.matches(itself)) continue
          let name = named(kid)
          let n = counts[name] = (counts[name] ?? 0) + 1
          let key = path + '>' + name + (n > 1 ? ':' + n : '')
          let r = kid.getBoundingClientRect()
          if (!r.width && !r.height) continue
          let [left, top, right, bottom] = cut(r, clip)
          if (right <= left || bottom <= top) continue
          let animated = carried ||
            !!kid.getAnimations?.().some((a) => a.playState == 'running')
          let width = right - left
          let x = left, y = top
          for (let up = kid.parentElement; up && up != doc.documentElement; up = up.parentElement) {
            x += up.scrollLeft || 0
            y += up.scrollTop || 0
          }
          seen.set(key, {
            view: [left, top, width],
            page: [x + (window.scrollX || 0), y + (window.scrollY || 0), width],
            animated,
          })
          next.push([kid, key, clips(kid) ? [left, top, right, bottom] : clip, animated])
        }
      }
      level = next
    }
    return seen
  }
  let far = (a, b) => Math.max(...a.map((n, i) => Math.abs(n - b[i])))
  let moves = []
  let moved = 0
  let last = from
  let note = (at, what, by) => {
    moved++
    last = Math.max(last, at)
    if (moves.length < 5) {
      moves.push({ at: Math.round(at), what: what.split('>').slice(-2).join('>').slice(-96), by: Math.round(by) })
    }
  }
  let compare = (was, now, at) => {
    let shifted = []
    for (let [key, part] of now) {
      let before = was.get(key)
      if (!before) continue
      let by = Math.min(far(before.view, part.view), far(before.page, part.page))
      if (by < MOVE) continue
      if (shifted.some((k) => key.startsWith(k + '>'))) continue
      if (part.animated || before.animated) continue
      shifted.push(key)
      note(at, key, by)
    }
  }
  let ended = false
  let was = shape()
  let quiet = performance.now()
  let dirty = false
  let timer = 0
  let idle = 0
  let watch = new window.MutationObserver((records) => records.every(moving) || wake())
  watch.observe(doc, { subtree: true, childList: true, attributes: true, characterData: true })
  let shifts
  if (window.PerformanceObserver?.supportedEntryTypes?.includes('layout-shift')) {
    shifts = new window.PerformanceObserver((list) => {
      for (let e of list.getEntries()) {
        if (e.hadRecentInput || e.startTime < from) continue
        let source = (e.sources ?? [])
          .find((s) => s.node?.nodeType == 1 && !s.node.closest(itself))
        if (!source && e.sources?.some((s) => s.node?.closest?.(itself))) continue
        let name = source ? named(source.node) : 'page'
        let by = source
          ? far([source.previousRect.x, source.previousRect.y, source.previousRect.width],
            [source.currentRect.x, source.currentRect.y, source.currentRect.width])
          : 0
        if (by >= MOVE) note(e.startTime, '>' + name, by)
      }
      wake()
    })
    shifts.observe({ type: 'layout-shift', buffered: true })
  }
  let inputs = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'resize']
  let end = () => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    watch.disconnect()
    shifts?.disconnect()
    for (let type of inputs) removeEventListener(type, end, true)
    doc.removeEventListener('visibilitychange', hidden)
    done({ settled: Math.round(last), moves, moved })
  }
  let hidden = () => doc.visibilityState == 'hidden' && end()
  let tick = () => {
    soon = false
    if (ended) return
    let now = performance.now()
    // A change no mutation says (a sheet or font in) is read once a second.
    if (dirty || ++idle % 5 == 0) {
      dirty = false
      let shaped = shape()
      let before = moved
      compare(was, shaped, now)
      if (moved > before) quiet = now
      was = shaped
    }
    if (doc.querySelector('${stillComing}')) quiet = now
    if (now - from >= LONGEST || now - quiet >= QUIET && now - from >= QUIET) return end()
    timer = setTimeout(tick, 200)
  }
  // A change is read in the frame that draws it, once however many came.
  let soon = false
  let wake = () => {
    dirty = true
    if (ended || soon) return
    soon = true
    clearTimeout(timer)
    timer = setTimeout(() => requestAnimationFrame(tick), 0)
  }
  for (let type of inputs) addEventListener(type, end, { capture: true, passive: true })
  doc.addEventListener('visibilitychange', hidden)
  for (let type of ['load', 'error']) doc.addEventListener(type, wake, true)
  doc.fonts?.addEventListener?.('loadingdone', wake)
  timer = setTimeout(tick, 200)
  return end
}`

// The picture and its replacement share an observer across document.open().
export let openProgram: string = `(endpoint, source) => {
  if (top != self) return
  let key = Symbol.for('yaks.open')
  let held = window[key]
  if (!held) {
    // The mark @yaks/redirect adds last to a query, cut out as text so the rest
    // of the address stays as it was written.
    let unmarked = location.href.replace(/[?&]yak-again=[^&#]*/, '')
    if (unmarked != location.href) history.replaceState(history.state, '', unmarked)
    let url = new URL(location.href)
    let pushed = url.searchParams.get('${PUSH_OPEN}') == 'push'
    if (pushed) {
      url.searchParams.delete('${PUSH_OPEN}')
      history.replaceState(history.state, '', url.href)
    }
    let checked = navigator.webdriver ||
      new URLSearchParams(location.search).get('utm_source') == 'agent-check'
    let nav = performance.getEntriesByType('navigation')[0]
    let picture = !!source
    let headStart = picture ? undefined
      : performance.getEntriesByName('${HEAD_START}', 'mark')[0]?.startTime
    let ua = navigator.userAgent
    let short = Math.min(screen.width, screen.height)
    let long = Math.max(screen.width, screen.height)
    let device = /iPhone/.test(ua) && short == 375 && long == 812 ? 'iphone-compact'
      : /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ||
        (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'tablet'
      : /Mobile|iPhone|Android/i.test(ua) ? 'phone' : 'desktop'
    let open = {
      source: pushed ? 'push' : source || 'cold', picture, device,
      installed: !!navigator.standalone ||
        matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches,
      headStart,
      // When the observer ran, after the earlier head setup scripts.
      head: performance.now(),
      paint: null, usable: null, settled: null,
      server: picture || !nav || !nav.responseStart ? null : nav.responseStart - nav.requestStart,
      estimated: false,
      controlled: self.origin !== 'null' && !!navigator.serviceWorker?.controller,
    }
    // The page of this site the person left for this one, whose renderer
    // may still have held the main thread as this document started.
    try {
      let left = new URL(document.referrer)
      if (left.origin == location.origin) {
        open.from = left.pathname + (left.searchParams.has('app') ? '?app' : '')
      }
    } catch {}
    // Hidden before it was sent, from its start or put behind another tab as
    // it loaded: the browser holds back a hidden page, and nobody waited.
    // This runs once the document arrives, so a tab opened behind and looked
    // at only then is known by the browser's own record of it.
    if (document.visibilityState == 'hidden' ||
      performance.getEntriesByType('visibility-state').some((e) => e.name == 'hidden')) {
      open.unseen = true
    }
    document.addEventListener('visibilitychange', () => {
      if (!sent && document.visibilityState == 'hidden') open.unseen = true
    })
    // Read as it is sent, when the response has ended. A picture's says how
    // long its worker took to start and to answer with it.
    let navigation = () => nav && {
      workerStart: nav.workerStart,
      fetchStart: nav.fetchStart,
      requestStart: nav.requestStart,
      responseStart: nav.responseStart,
      ...Object.fromEntries(${
  JSON.stringify(NAVIGATION_DETAILS)
}.map((key) => [key, nav[key]])),
    }
    let id = !checked && crypto.randomUUID?.()
    let at = Math.floor(performance.timeOrigin)
    let sent = false
    let ready = false
    let replaced = Infinity
    let observer
    let saw = () => performance.getEntriesByName('first-contentful-paint')[0]?.startTime
    let send = (leaving = false) => {
      if (sent || (!leaving && (!ready || open.paint == null || open.settled == null))) return
      // Left before it held still: its layout as far as it was watched.
      stopSettling?.()
      if (sent) return
      sent = true
      if (leaving && open.usable == null) open.left = true
      if (document.visibilityState == 'hidden') open.hidden = true
      observer?.disconnect()
      // Paint Timing can publish after the frame callback. Its timestamp
      // still belongs to the picture if the fresh document was not in yet.
      let exact = saw()
      if (exact != null && exact <= replaced) {
        open.paint = exact
        open.estimated = false
        if (picture) {
          performance.clearMarks('yak-picture-paint')
          performance.mark('yak-picture-paint', { startTime: exact })
        }
      }
      if (open.usable != null) open.usable = Math.max(open.usable, open.paint ?? 0)
      // A page that never moved was laid out as it painted.
      if (open.settled != null) {
        open.settled = open.moved ? Math.max(open.settled, open.paint ?? 0) : open.paint
      }
      if (!id) return
      open.navigation = navigation()
      if (nav?.decodedBodySize) open.bytes = nav.decodedBodySize
      // The last files in before usable (or leaving). Keep the last sheet
      // even when later JS chunks would otherwise crowd it out: it can hold
      // the first paint and any inline script after it.
      let until = open.usable ?? performance.now()
      let resources = performance.getEntriesByType('resource')
        .filter((r) => typeof r.name == 'string' && /^(script|link|other)$/.test(r.initiatorType) &&
          r.name.startsWith(location.origin + '/') && r.responseEnd <= until)
        .sort((a, b) => b.responseEnd - a.responseEnd)
      let last = resources.slice(0, 3)
      let sheet = resources.find((r) => /\\.css$/i.test(new URL(r.name).pathname))
      if (sheet && !last.includes(sheet)) last[2] = sheet
      let waited = last.map((r) => ({
        name: new URL(r.name).pathname.split('/').pop().slice(0, 64),
        start: r.startTime, worker: r.workerStart, end: r.responseEnd,
        bytes: r.transferSize,
      }))
      if (waited.length) open.waited = waited
      // What held the main thread before then.
      if (busyObserver) {
        frames.push(...busyObserver.takeRecords())
        busyObserver.disconnect()
        let busy = frames.filter((f) => f.startTime < until)
        if (busy.length) {
          let file = (url) => {
            try {
              return new URL(url).pathname.split('/').pop().replace(/[^\\w.-]/g, '').slice(0, 64)
            } catch {
              return ''
            }
          }
          open.busy = {
            frames: busy.length,
            total: busy.reduce((n, f) => n + f.duration, 0),
            blocking: busy.reduce((n, f) => n + f.blockingDuration, 0),
            scripts: busy.flatMap((f) => [...(f.scripts ?? [])])
              .sort((a, b) => b.duration - a.duration).slice(0, 3)
              .map((s) => ({ name: file(s.sourceURL), invoker: s.invokerType, ms: s.duration })),
          }
        }
      }
      open.ray ??= nav?.serverTiming?.findLast((t) => t.name == '${RAY_TIMING}')?.description
      // A page from the network says the server's own time on it: the
      // gateway's, or the front's when the front answered or passed it on.
      let timed = picture ? [] : (nav?.serverTiming ?? [])
        .filter((t) => t.name == 'gateway' || t.name == 'front')
      if (timed.length && open.gateway == null) {
        open.gateway = Math.max(...timed.map((t) => t.duration))
      }
      let body = JSON.stringify({ id, at, points: [], open })
      // The page's own door, whatever origin its <base> names.
      let to = new URL(endpoint, location.href).href
      if (!navigator.sendBeacon?.(to, body)) {
        void fetch(to, { method: 'POST', body, keepalive: true }).catch(() => {})
      }
    }
    // From its first paint, the page's layout until it holds still: its
    // load is the time to that final layout, and each move after the first
    // paint is said.
    let settle = ${settleProgram}
    let stopSettling
    let paint = (ms, estimated) => {
      if (open.paint != null) return
      observer?.disconnect()
      open.paint = ms
      open.estimated = estimated
      if (picture) performance.mark('yak-picture-paint', { startTime: ms })
      stopSettling = settle(ms, ({ settled, moves, moved }) => {
        open.settled = Math.max(settled, open.paint)
        if (moved) open.moved = moved
        if (moves.length) open.moves = moves
        performance.mark('yak-settled', { startTime: open.settled, detail: { moved, moves } })
        send()
      })
      send()
    }
    // Long frames, from before this script ran, to tell a busy main thread
    // from a slow network.
    let frames = []
    let busyObserver
    if (window.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame')) {
      busyObserver = new window.PerformanceObserver((list) => frames.push(...list.getEntries()))
      busyObserver.observe({ type: 'long-animation-frame', buffered: true })
    }
    let first = saw()
    if (first != null) paint(first, false)
    else if (window.PerformanceObserver?.supportedEntryTypes?.includes('paint')) {
      observer = new PerformanceObserver((list) => {
        let seen = list.getEntriesByName('first-contentful-paint')[0]
        if (seen) paint(seen.startTime, false)
      })
      observer.observe({ type: 'paint', buffered: true })
    }
    let parsed = (run) => {
      if (document.readyState == 'loading') {
        document.addEventListener('DOMContentLoaded', run, { once: true })
      } else run()
    }
    let frame = new Promise((done) => parsed(() => {
      open.parsed ??= performance.now()
      requestAnimationFrame(() => {
        open.frame ??= performance.now()
        setTimeout(() => {
          // Timing never holds what waits on the frame (@yaks/web/picture).
          try {
            let seen = saw()
            if (seen != null || !observer || picture) paint(seen ?? performance.now(), seen == null)
          } finally {
            done()
          }
        }, 0)
      })
    }))
    held = {
      frame,
      // A move in place (@yaks/timing/interaction-browser) watched the same
      // way, from the frame it drew.
      settle,
      // How far a picture's bootstrap came (@yaks/web/picture).
      // Each stage's time too, so a slow open says which of them held it.
      step: (stage) => {
        open.stage = stage
        open.stages ??= {}
        open.stages[stage] ??= performance.now()
      },
      swapping: () => replaced = performance.now(),
      waited: (ms, gateway, ray) => {
        open.server = ms
        if (gateway != null) open.gateway = gateway
        if (ray) open.ray = ray
        performance.mark('yak-open-server', { detail: ms })
      },
      ready: (painted = false) => {
        let usable = () => {
          let mark = performance.getEntriesByName('yak-usable')[0]
          if (!mark && document.querySelector('${visibleOpening}, script[data-operator-chat]:not([hidden] *)')) return
          open.usable = mark?.startTime ?? performance.now()
          if (!mark) performance.mark('yak-usable')
          ready = true
          send()
        }
        if (!painted) return parsed(usable)
        let seen = saw()
        if (seen != null || !observer) paint(seen ?? performance.now(), seen == null)
        usable()
      },
      offline: () => {
        ready = true
        send()
      },
      leave: () => send(true),
    }
    window[key] = held
  }
  addEventListener('pagehide', held.leave, { once: true })
  if (!source) held.ready()
  return held
}`

/** Script installed by a platform page or a picture that stands in for it. */
export let openScript = (
  endpoint?: string,
  source?: 'picture' | 'shell' | 'push',
  program: string = openProgram,
): string =>
  `(${program})(${
    endpoint
      ? JSON.stringify(endpoint)
      : 'document.currentScript.dataset.yakOpen'
  },${JSON.stringify(source ?? null)})`
