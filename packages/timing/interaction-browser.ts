// The input and paint boundary shared by the platform's documents. Most
// controls need only their native input or DOM change. An asynchronous
// result takes its input with @yaks/ui/interaction before doing any work.
import { moving, RESULT, type ResultEvent } from '@yaks/ui/interaction'
import { navigationRay } from '@yaks/trace/browser'
import {
  type Batch,
  MAX_MS,
  MAX_POINTS,
  type Move,
  type Navigation,
  NAVIGATION_DETAILS,
  phases,
  type Point,
  serverOwn,
} from './interaction.ts'

type Browser = Window & typeof globalThis
type Scheduler = {
  postTask?: (run: () => void, options: { priority: string }) => unknown
}
/** How a document's interactions are named and where each batch goes. */
export type Labels = {
  page: (url: URL) => string
  target: (el: Element, url: URL, event: string) => string
  form?: (pathname: string) => string | undefined
  send: (batch: Batch) => void
  explicit?: (target: string) => boolean
  measured?: (point: Point, began: number) => void
  // Watch the page from `from` (a frame drawn) until its layout holds still,
  // then say when it last moved and how many parts did; returns how to end
  // the watch now.
  settle?: Settle
}
/** A watch of a page's layout from a frame it drew until it holds still. */
export type Settle = (
  from: number,
  done: (held: { settled: number; moved: number; moves?: Move[] }) => void,
) => () => void
// The press's point once its page holds still: from the press to the final
// layout (`settled`) and how many parts moved after the frame `end` drew.
let settling = (
  settle: Settle | undefined,
  point: Point,
  end: number,
  done: (point: Point) => void,
) => {
  if (!settle) return done(point), () => {}
  return settle(end, ({ settled, moved, moves }) =>
    done({
      ...point,
      settled: point.ms + Math.max(0, settled - end),
      ...moved ? { moved } : {},
      ...moves?.length ? { moves } : {},
    }))
}
type Input = {
  event: Event
  at: Element
  began: number
  page: string
  target: string
  // a press on a link to a page of this site, whose page is timed to its
  // final layout
  goes?: boolean
  owned?: boolean
  scheduled?: boolean
  done?: boolean
  changed?: boolean
}
// `before` is the leaving document's time origin and `left` when it went.
type Crossing = Pick<Input, 'page' | 'target' | 'began'> & {
  form?: string
  before: number
  left: number
}
let CROSSING = 'yak-interaction-crossing'
let DELAY = 2_000
// Two documents' clocks can disagree by a little rounding.
let SLACK = 5
let LISTENING = Symbol.for('yaks.interactions')

let element = (e: Event): Element | undefined =>
  e.composedPath().find((node) => (node as Node).nodeType == 1) as
    | Element
    | undefined

// Modified clicks and links leaving this tab have no result in this document.
let ordinary = (e: MouseEvent) =>
  e.button == 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
let self = (at: string | null) => !at || at.toLowerCase() == '_self'

// Where a press takes this tab: a page of this site the next document
// finishes, `away` for a link or form whose result is in no document of this
// tab or site (another tab, a download, another site), else nowhere. A press
// going away is never timed: what the page measures is the browser opening a
// tab or starting to leave, which Chromium does inside the click's dispatch.
let native = (e: Event, at: Element, here: URL): URL | 'away' | undefined => {
  let field = (e as SubmitEvent).submitter
  let link = e.type == 'click' && at.closest('a[href]')
  if (
    link && (link.hasAttribute('download') ||
      !self(link.getAttribute('target')))
  ) return 'away'
  if (
    e.type == 'submit' && !self(
      field?.getAttribute('formtarget') ?? at.getAttribute('target'),
    )
  ) return 'away'
  if (
    e.type == 'submit' &&
    (field?.getAttribute('formmethod') ?? at.getAttribute('method'))
        ?.toLowerCase() ==
      'dialog'
  ) return
  let href = link
    ? link.getAttribute('href')
    : e.type == 'submit'
    ? field?.getAttribute('formaction') ?? at.getAttribute('action') ??
      here.href
    : null
  if (href == null) return
  try {
    let to = new URL(href, here)
    return to.origin == here.origin ? to : 'away'
  } catch { /* the browser ignores an invalid destination too */ }
}

let sameDocument = (to: URL, here: URL) =>
  to.pathname == here.pathname && to.search == here.search &&
  (to.hash != here.hash || to.href.endsWith('#') || !!to.hash)

// requestAnimationFrame starts before layout and paint. A task queued from
// it reads the end of that rendering opportunity, without adding a frame.
// Queued ahead of other tasks where the browser ranks them, it reads that end
// before work put off until the same frame was drawn (a part mounting once
// shown), which is that work's time, not the press's.
let painted = (win: Browser, after: (end: number) => void) =>
  win.requestAnimationFrame(() => {
    let read = () => after(win.performance.now())
    let { scheduler } = win as { scheduler?: Scheduler }
    if (scheduler?.postTask) {
      scheduler.postTask(read, { priority: 'user-blocking' })
    } else win.setTimeout(read, 0)
  })

let local = (win: Browser) => {
  let read = (): Crossing | undefined => {
    try {
      let held = win.sessionStorage.getItem(CROSSING)
      win.sessionStorage.removeItem(CROSSING)
      if (held) return JSON.parse(held)
    } catch { /* storage is optional */ }
  }
  let keep = (crossing: Crossing) => {
    try {
      win.sessionStorage.setItem(CROSSING, JSON.stringify(crossing))
    } catch { /* storage is optional */ }
  }
  return { read, keep }
}

let firstPaint = (win: Browser, finish: (end: number) => void) => {
  let fcp = (entries: PerformanceEntry[]) =>
    entries.find((e) => e.name == 'first-contentful-paint')?.startTime
  let seen = fcp(win.performance.getEntriesByType('paint'))
  if (seen != null) return finish(seen)
  if (win.PerformanceObserver?.supportedEntryTypes?.includes('paint')) {
    let paints = new win.PerformanceObserver((list) => {
      let end = fcp(list.getEntries())
      if (end == null) return
      paints.disconnect()
      finish(end)
    })
    paints.observe({ type: 'paint', buffered: true })
    return
  }
  if (win.document.readyState == 'loading') {
    win.document.addEventListener(
      'DOMContentLoaded',
      () => painted(win, finish),
      {
        once: true,
      },
    )
  } else painted(win, finish)
}

let crossed = (
  win: Browser,
  store: ReturnType<typeof local>,
  record: (point: Point, end: number) => void,
  labels: Labels,
  restored = false,
) => {
  let held = store.read()
  let perf = win.performance
  if (!held || Math.abs(perf.timeOrigin + perf.now() - held.began) > MAX_MS) {
    return
  }
  // Only the document whose navigation the leaving page started finishes its
  // input. One that started later (back from another site's sign-in page)
  // would count the time the person spent there.
  if (!restored && perf.timeOrigin > held.left + SLACK) return
  // Chromium's static routing timings are not in the DOM's types yet.
  let nav = perf.getEntriesByType('navigation')[0] as
    | PerformanceNavigationTiming & Navigation
    | undefined
  let form = !restored && held.target == 'submit' &&
    typeof held.form == 'string' && labels.form?.(held.form)
  let landing = form
    ? { form, destination: labels.page(new URL(win.location.href)) }
    : {}
  let finish = (end: number) => {
    let ms = perf.timeOrigin + end - held.began
    if (ms < 0 || win.document.visibilityState == 'hidden') return
    // From the navigation's start: a form's post and its redirects are as
    // much the server's as the page they lead to.
    let server = nav && !restored ? nav.responseEnd : 0
    let ready = restored ? end : nav?.domInteractive || end
    let ray = !restored && navigationRay(nav?.serverTiming)
    let gateway = restored ? undefined : serverOwn(nav?.serverTiming)
    let navigation = nav && !restored
      ? Object.fromEntries(
        NAVIGATION_DETAILS.flatMap((key) =>
          typeof nav[key] == 'number' ? [[key, nav[key]]] : []
        ),
      )
      : undefined
    record({
      page: held.page,
      target: held.target,
      ms,
      ...phases(ms, 0, server, end - ready),
      ...ray ? { ray } : {},
      ...landing,
      ...navigation ? { navigation } : {},
      ...gateway == null ? {} : { gateway },
    }, end)
  }
  if (restored) painted(win, finish)
  else if (held.before != perf.timeOrigin && nav?.type != 'reload') {
    firstPaint(win, finish)
  }
}

/** Listen once on a document. Inputs without a visible result fall out of
 * the local frame, and an explicit completion cannot also report a pending
 * frame or a background refresh. Return whether this call began listening. */
export let interactions = (win: Browser, labels: Labels): boolean => {
  let { document: doc, performance: perf } = win
  if (Object.hasOwn(doc, LISTENING)) return false
  Object.defineProperty(doc, LISTENING, { value: true })
  let points: Point[] = []
  let timer = 0
  let flush = () => {
    win.clearTimeout(timer)
    timer = 0
    if (!points.length) return
    let batch = {
      id: win.crypto.randomUUID(),
      at: Math.floor(perf.timeOrigin + perf.now()),
      points,
    }
    points = []
    labels.send(batch)
  }
  let record = (point: Point) => {
    if (point.ms > MAX_MS) return
    points.push(point)
    if (points.length == MAX_POINTS) flush()
    else if (!timer) timer = win.setTimeout(flush, DELAY)
  }
  // Presses whose pages are still being watched, each ended (and so
  // recorded as far as it was watched) before the batch leaves.
  let watching = new Set<() => void>()
  let settled = (point: Point, end: number, done = record) => {
    let held = false
    let stop = settling(labels.settle, point, end, (p) => {
      held = true
      done(p)
    })
    if (held) watching.delete(stop)
    else watching.add(stop)
  }
  let landed = () => {
    for (let stop of [...watching]) stop()
  }

  let store = local(win)
  let recent: Input | undefined
  let crossing: { input: Input; event?: Event; form?: string } | undefined
  let events = new WeakMap<Event, Input>()
  let timings: PerformanceEventTiming[] = []
  let remember = (entries: PerformanceEntry[]) => {
    timings.push(...entries as PerformanceEventTiming[])
    if (timings.length > 64) timings.splice(0, timings.length - 64)
  }
  let observer: PerformanceObserver | undefined
  if (win.PerformanceObserver?.supportedEntryTypes?.includes('event')) {
    observer = new win.PerformanceObserver((list) =>
      remember(list.getEntries())
    )
    let options = { type: 'event', buffered: true, durationThreshold: 16 }
    observer.observe(options)
  }
  let timing = (input: Input) => {
    remember(observer?.takeRecords() ?? [])
    return timings.findLast((e) =>
      e.name == input.event.type && Math.abs(e.startTime - input.began) < 1
    )
  }
  let finish = (
    input: Input,
    end: number,
    ready?: number,
    server = 0,
    ray?: string,
  ) => {
    if (input.done || doc.visibilityState == 'hidden') return
    input.done = true
    let heard = timing(input)
    let began = heard?.startTime ?? input.began
    let ms = Math.max(0, end - began)
    let point = {
      page: input.page,
      target: input.target,
      ms,
      ...ray ? { ray } : {},
      ...phases(
        ms,
        heard ? heard.processingStart - began : 0,
        server,
        end - (ready ?? heard?.processingEnd ?? end),
      ),
    }
    let measured = (p: Point) => {
      labels.measured?.(p, began)
      record(p)
    }
    if (input.goes) settled(point, end, measured)
    else measured(point)
  }
  let localFrame = (input = recent, check = () => true) => {
    if (!input || input.owned || input.scheduled || input.done) return
    input.scheduled = true
    let ready = perf.now()
    painted(win, (end) => {
      if (input.owned) return
      let pending = crossing?.input == input &&
        !crossing.event?.defaultPrevented
      if (!pending && check()) {
        finish(input, end, timing(input) ? undefined : ready)
      } else input.scheduled = false
    })
  }
  let changed = () => {
    if (!recent) return
    recent.changed = true
    localFrame(recent)
  }
  // A part that moves by itself (a yak's loop, a duration counting up) is no
  // input's result: counted, it would time a press on nothing to whatever
  // else held the page until its next frame.
  let result = (records: MutationRecord[]) => records.some((r) => !moving(r))
  let changes = new win.MutationObserver((records) => {
    if (result(records)) changed()
  })
  let look = (input: Input) => {
    // Keep a change from a previous input even when both reach the same frame.
    if (result(changes.takeRecords())) changed()
    recent = input
    changes.observe(doc.body ?? doc.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
    win.requestAnimationFrame(() => {
      if (recent != input) return
      if (result(changes.takeRecords())) changed()
      changes.disconnect()
      recent = undefined
    })
  }
  let begin = (e: Event) => {
    if (!e.isTrusted || doc.visibilityState == 'hidden') return
    if (e.type == 'click' && !ordinary(e as MouseEvent)) return
    let at = element(e)
    if (!at) return
    let here = new URL(win.location.href)
    // Enter can issue a click as its default action and a submit then
    // follows that click. Carry the initiating clock through both.
    let sameKey = recent && !recent.owned && !recent.done &&
      (recent.event.type == 'keydown' || recent.event.type == 'keyup') &&
      e.type == 'click' && (e as MouseEvent).detail == 0 &&
      (recent.at.contains(at) || at.contains(recent.at))
    let button = (e as SubmitEvent).submitter
    let submits = e.type == 'submit' && recent && at.contains(recent.at)
    let prior = sameKey || submits ? recent : undefined
    let input = prior ?? {
      event: e,
      at,
      began: Math.min(perf.now(), e.timeStamp),
      page: labels.page(here),
      target: '',
    }
    let to = native(e, at, here)
    if (to == 'away') {
      input.done = true
      crossing = undefined
      return
    }
    input.target = labels.target(button ?? at, here, e.type)
    if (to && e.type == 'click') input.goes = true
    events.set(e, input)
    if (!labels.explicit?.(input.target)) look(input)
    if (to && e.type == 'click' && sameDocument(to, here)) {
      localFrame(input, () => !e.defaultPrevented || !!input.changed)
    } else if (to) {
      crossing = {
        input,
        event: e,
        form: e.type == 'submit' && input.target == 'submit'
          ? labels.form?.(to.pathname)
          : undefined,
      }
    } else crossing = undefined
  }

  let capture = { capture: true, passive: true }
  for (let type of ['click', 'keydown', 'keyup', 'submit']) {
    win.addEventListener(type, begin, capture)
  }
  for (let type of ['input', 'change', 'focusin', 'scroll', 'toggle']) {
    win.addEventListener(type, (e) => {
      if (e.isTrusted) changed()
    }, capture)
  }
  doc.addEventListener(RESULT, (e) => {
    let { input: event, take } = (e as CustomEvent<ResultEvent>).detail
    let input = event ? events.get(event) : recent
    if (!input || input.done || input.owned) return
    input.owned = true
    take({
      drawn: (server, ray) => {
        let ready = perf.now()
        painted(win, (end) => finish(input, end, ready, server, ray))
      },
      leaving: () => crossing = { input },
      cancel: () => input.done = true,
    })
  })
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState == 'hidden') landed(), flush()
  })
  win.addEventListener('pagehide', () => {
    let next = crossing
    crossing = undefined
    if (next && !next.event?.defaultPrevented && !next.input.done) {
      let { page, target, began } = next.input
      store.keep({
        page,
        target,
        ...next.form ? { form: next.form } : {},
        began: perf.timeOrigin + began,
        before: perf.timeOrigin,
        left: perf.timeOrigin + perf.now(),
      })
    }
    landed()
    flush()
  })
  win.addEventListener('pageshow', (e) => {
    if (e.persisted) crossed(win, store, settled, labels, true)
  })
  crossed(win, store, settled, labels)
  return true
}
