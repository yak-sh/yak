// A page's interaction timings, watched in its browser and posted to the door
// its `data-yak-interaction` names (./interaction-report.ts). The page's own
// script lends the names it reports by, so only those ever leave the page.
import {
  interactions,
  type Labels,
  type Settle,
} from '@yaks/timing/interaction-browser'
import { type Batch, phases, type Point } from '@yaks/timing/interaction'

type Browser = Window & typeof globalThis

// The tab's mark that a page of it is open: set as one shows, taken away as
// it leaves. A reload that finds it still set follows a page that never left.
let HERE = 'yak-here'

/**
 * The point a reloaded document is counted as, once it first paints: its
 * page, why it reloaded (the target `named` gives its cause), and how long the person looked at
 * nothing in between, from the reload to the new page's first paint. The
 * cause is the one the reloading script stamped (`yak-reload`), else
 * `discarded` where the page before never left (the browser or the phone let
 * go of it and brought it back), else none: the person reloaded it. Null for
 * a document that was not reloaded. Both marks are taken either way, so a
 * stale one counts nothing.
 */
export let reloaded = (
  win: Browser,
  page: string,
  named: (cause: string | null) => string,
): Promise<Point | null> => {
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
        target: named(cause),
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

/** What a page's script names of its pages and controls
 * (@yaks/platform/interaction is yaks.app's). */
export type Watching = Pick<Labels, 'page' | 'target' | 'form' | 'explicit'> & {
  /** the target a reloaded page is counted under, by why it reloaded */
  reload: (cause: string | null) => string
  /** the source the fleet's own checks tag a visit with, never sent
   * (@yaks/browser/checking `CHECK`) */
  check: string
}

/** Watch this document's interactions and its reload, sending each to the
 * page's door. Does nothing outside a top-level document. */
export let watch = (names: Watching): void => {
  let view = typeof document == 'undefined' ? null : document.defaultView
  if (!view || view.top != view) return
  let { page } = names
  let door = document.querySelector('[data-yak-interaction]')
    ?.getAttribute('data-yak-interaction')
  // The page's own door, whatever origin its `<base>` names.
  let endpoint = door && new URL(door, location.href).href
  let test = () =>
    navigator.webdriver ||
    new URLSearchParams(location.search).get('utm_source') == names.check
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
    page,
    target: names.target,
    form: names.form,
    send,
    explicit: names.explicit,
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
    void reloaded(view, page(here), names.reload)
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
