import { NAVIGATION_DETAILS } from '@yaks/timing/interaction'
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

// The picture and its replacement share an observer across document.open().
export let openProgram: string = `(endpoint, source) => {
  if (top != self) return
  let key = Symbol.for('yaks.open')
  let held = window[key]
  if (!held) {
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
      paint: null, usable: null,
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
    if (document.visibilityState == 'hidden') open.unseen = true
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
      if (sent || (!leaving && (!ready || open.paint == null))) return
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
      if (!navigator.sendBeacon?.(endpoint, body)) {
        void fetch(endpoint, { method: 'POST', body, keepalive: true }).catch(() => {})
      }
    }
    let paint = (ms, estimated) => {
      if (open.paint != null) return
      observer?.disconnect()
      open.paint = ms
      open.estimated = estimated
      if (picture) performance.mark('yak-picture-paint', { startTime: ms })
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
      // How far a picture's bootstrap came (@yaks/web/picture).
      step: (stage) => open.stage = stage,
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
  program = openProgram,
): string =>
  `(${program})(${
    endpoint
      ? JSON.stringify(endpoint)
      : 'document.currentScript.dataset.yakOpen'
  },${JSON.stringify(source ?? null)})`
