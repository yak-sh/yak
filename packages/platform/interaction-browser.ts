import { interactions, type Settle } from '@yaks/timing/interaction-browser'
import { type Batch, phases, type Point } from '@yaks/timing/interaction'
import { CHECK } from '@yaks/browser/checking'
import { loginForm, pageKind, reloadTarget, targetKind } from './interaction.ts'

type Browser = Window & typeof globalThis

// The tab's mark that a page of it is open: set as one shows, taken away as
// it leaves. A reload that finds it still set follows a page that never left.
let HERE = 'yak-here'

/**
 * The point a reloaded document is counted as, once it first paints: its
 * page, why it reloaded (`reloadTarget`), and how long the person looked at
 * nothing in between, from the reload to the new page's first paint. The
 * cause is the one the reloading script stamped (`yak-reload`), else
 * `discarded` where the page before never left (the browser or the phone let
 * go of it and brought it back), else none: the person reloaded it. Null for
 * a document that was not reloaded. Both marks are taken either way, so a
 * stale one counts nothing.
 */
export let reloaded = (win: Browser, page: string): Promise<Point | null> => {
  let cause: string | null = null
  let { sessionStorage: kept } = win
  try {
    let stamped = kept.getItem('yak-reload')
    let stayed = kept.getItem(HERE) != null
    kept.removeItem('yak-reload')
    kept.setItem(HERE, '')
    cause = stamped ?? (stayed ? 'discarded' : null)
    win.addEventListener('pagehide', () => kept.removeItem(HERE))
    win.addEventListener(
      'pageshow',
      (e) => e.persisted && kept.setItem(HERE, ''),
    )
  } catch { /* a sandboxed page is counted without its cause */ }
  let nav = win.performance.getEntriesByType?.('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined
  if (nav?.type != 'reload' || !win.PerformanceObserver) {
    return Promise.resolve(null)
  }
  return new Promise((done) => {
    let observer = new win.PerformanceObserver((list) => {
      let paint = list.getEntriesByName('first-contentful-paint')[0]
      if (!paint) return
      observer.disconnect()
      let ms = paint.startTime
      let server = Math.min(ms, nav.responseStart)
      done({
        page,
        target: reloadTarget(cause),
        ms,
        ...phases(ms, 0, server, ms - server),
      })
    })
    observer.observe({ type: 'paint', buffered: true })
  })
}

// The page's open observer (open-script.ts), which watches its layout once
// drawn: a press is timed to its page's final layout the same way.
let openSettle = (win: Browser): Settle | undefined =>
  (win as unknown as Record<symbol, { settle?: Settle } | undefined>)[
    Symbol.for('yaks.open')
  ]?.settle

let view = typeof document == 'undefined' ? null : document.defaultView
if (view && view.top == view) {
  let door = document.querySelector('[data-yak-interaction]')
    ?.getAttribute('data-yak-interaction')
  // The page's own door, whatever origin its `<base>` names.
  let endpoint = door && new URL(door, location.href).href
  let test = () =>
    navigator.webdriver ||
    new URLSearchParams(location.search).get('utm_source') == CHECK
  let checked = test()
  let send = (batch: Batch) => {
    if (!endpoint || checked || test()) return
    let body = JSON.stringify(batch)
    if (navigator.sendBeacon?.(endpoint, body)) return
    void fetch(endpoint, {
      method: 'POST',
      body,
      keepalive: true,
    }).catch(() => {/* telemetry can be lost when the document closes */})
  }
  let listening = interactions(view, {
    page: (url) => pageKind(url.pathname, url.searchParams.has('app')),
    target: targetKind,
    form: loginForm,
    send,
    explicit: (target) => target == 'home-background',
    settle: (from, done) =>
      openSettle(view)?.(from, done) ??
        (done({ settled: from, moved: 0 }), () => {}),
    measured: checked
      ? (point, began) =>
        performance.measure('yak-interaction', {
          start: began,
          duration: point.ms,
          detail: { url: location.href, ...point },
        })
      : undefined,
  })
  // In-place navigation can load another release's copy of this module.
  // Both copies see the original document's navigation and first paint.
  if (listening) {
    let here = new URL(location.href)
    void reloaded(view, pageKind(here.pathname, here.searchParams.has('app')))
      .then((point) =>
        point &&
        send({
          id: crypto.randomUUID(),
          at: Math.floor(performance.timeOrigin + performance.now()),
          points: [point],
        })
      )
  }
}
