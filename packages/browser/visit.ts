// What yak-browser does with a request: a page's address, viewport, the
// cookies it is opened with, the steps a person takes on it and, for a page
// not yet deployed, the document it answers with posted in, its
// screenshots, text, console, dialogs, errors, status and accessibility check
// out, with the browser time it held. Browser control runs on Cloudflare; the small
// session interface lets the load, steps, diagnostics and cleanup run in
// process without a local browser.
import { type Clock, type Hold, sleep, system } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import { heard } from '@yaks/outside'
import { browserRequestId } from '@yaks/trace/browser'
import { nearest } from '@yaks/vocab'
import { checking } from './checking.ts'
import { audit, type Axe, type Checked, interruption } from './preview-audit.ts'
import { FIT, type Fit } from './preview-fit.ts'
import { bounded, BrowserTimeout } from '@yaks/browser/time'
import {
  DATA,
  FIND,
  MOST,
  PREVIEW_STEPS,
  PREVIEW_STEPS_HELP,
  PREVIEW_WAIT,
  PREVIEW_WAIT_CAPPED,
  PREVIEW_WAIT_HELP,
  PREVIEW_WAIT_SPAN,
  QUIET,
  RENDER,
  REVEAL,
  REVEAL_POLL,
  STEP,
  watches,
} from '@yaks/browser/limits'
import { type TraceRead, tracing } from './trace.ts'
import { type Scroll, SCROLL_READ, SCROLL_SCRIPT, steady } from './scroll.ts'
import { recording } from './record.ts'
import {
  BROWSE_ID,
  clip,
  HTML_BYTES,
  HTML_LIMIT,
  PROGRESS,
  readAsk,
  WIRE,
} from './visit-wire.ts'
import { type Screens, streamBrowse } from './stream.ts'
import { holding } from '@yaks/blob/stream'
import {
  type MockupAssets,
  mockupAssets,
  type MockupFile,
  mockupPath,
  serveMockup,
} from './mockup.ts'

import {
  CONNECT,
  OPEN,
  RELEASE,
  type SessionOptions,
  type Sessions,
  withSession,
} from '@yaks/browser/session'

export { CONNECT, OPEN, RELEASE } from '@yaks/browser/session'
export {
  FIND,
  MOST,
  PREVIEW_STEPS,
  PREVIEW_STEPS_HELP,
  PREVIEW_VIEW,
  PREVIEW_WAIT,
  PREVIEW_WAIT_EXAMPLE,
  PREVIEW_WAIT_HELP,
  PREVIEW_WAIT_RANGE,
  QUIET,
  RENDER,
  STEP,
} from '@yaks/browser/limits'
export { bounded, BrowserTimeout } from '@yaks/browser/time'
export { frameAt, frameName } from './record.ts'
export { SCROLL_BUDGET, slowScroll } from './scroll.ts'

/** A window: its size, how long to wait after loading, whether it is a
 * phone's (touch events, a mobile viewport), and whether the system asks for
 * the dark theme. `settle` makes that wait the most it may take: it ends once
 * nothing the page draws or runs with has loaded for {@link QUIET} ms, and
 * lets it last up to {@link DATA} ms while a request for data is still out.
 * `cpu` slows the processor by that factor and `network`
 * holds the connection to a mobile one (`NETWORKS`), as a slower phone
 * opens the page; `cold` opens it with no cache, service worker or stored
 * data from an earlier visit, as a first open does. `trace` records what
 * the page's main thread did while the steps ran (./trace.ts), and
 * `record` films the page while they ran, a frame each time it changed
 * (./record.ts). */
export type View = {
  width: number
  height: number
  wait: number
  settle?: boolean
  touch?: boolean
  dark?: boolean
  cpu?: number
  network?: Network
  cold?: boolean
  trace?: boolean
  record?: boolean
}

/** Chrome DevTools' own mobile presets: round trip in ms, and bytes a
 * second each way. */
export let NETWORKS = {
  'slow-4g': { latency: 562.5, down: 1.6e6 / 8 * 0.9, up: 750e3 / 8 * 0.9 },
  'fast-4g': { latency: 165, down: 9e6 / 8 * 0.9, up: 1.5e6 / 8 * 0.9 },
} as const
export type Network = keyof typeof NETWORKS
/** A cookie the page is opened with: a private app's sign-in. One with a
 * `url` and no `domain` is host-only, as a `__Host-` cookie must be. */
export type Cookie = {
  name: string
  value: string
  domain?: string
  url?: string
  path: string
  secure: boolean
  httpOnly: boolean
}
/**
 * One thing a person does on the page, in order after it loads:
 *
 *   tap       press the first element a selector names that shows (a touch
 *             on a phone's view)
 *   type      type text, into the first shown element a selector names or
 *             what has focus
 *   clear     empty the first shown field a selector names, as a person
 *             selecting all of it and deleting does
 *   press     press one key, such as `Enter`
 *   hover     rest the mouse on the first shown element a selector names,
 *             as a person does before pressing it
 *   swipe     drag a finger from one point to another, [x1, y1, x2, y2]
 *   keyboard  a phone's on-screen keyboard opens over this many pixels: the
 *             window shrinks by them, as it does for a page that asks to be
 *             resized (`interactive-widget=resizes-content`); 0 closes it
 *   wait      wait this many milliseconds
 *   until     wait for the first element a selector names to show, and go on
 *             as soon as it does; `within` is the most it waits, in
 *             milliseconds ({@link UNTIL} unless named). One that never shows
 *             ends the steps, and the visit answers with the page as it stands
 *   code      wait for the sign-in code the visit's caller reads from the
 *             letter to this address and sends while the visit is open, then
 *             type it as a type step does; `within` is the most it waits
 *             ({@link UNTIL} unless named). A code that never comes ends the
 *             steps as an `until` that never shows does
 *   shot      take a screenshot, kept under this name
 *   open      open this address, relative to the page, as a person opening
 *             it again does: a warm open, through what the first one cached
 *   push      push this message to the site's service worker, as its push
 *             service would
 *   offline   take the page and its service worker off the network (true),
 *             or back onto it at the view's speed (false)
 *   eval      run this expression in the page, as its own scripts run, and
 *             say what it came to (awaited, as JSON): a measure taken or a
 *             change tried in place
 *
 * `in` names a frame on the page, and the step's selector is then read inside
 * that frame.
 */
export type Step =
  | { tap: string; in?: string }
  | { type: string; into?: string; in?: string }
  | { clear: string; in?: string }
  | { press: string }
  | { history: 'back' | 'forward' }
  | { hover: string; in?: string }
  | { swipe: [number, number, number, number] }
  | { keyboard: number }
  | { wait: number }
  | { until: string; within?: number; in?: string }
  | { code: string; into?: string; within?: number; in?: string }
  | { shot: string }
  | { open: string }
  | { push: unknown }
  | { offline: boolean }
  | { eval: string }

/** A visit as one of our own checks makes it: every page it opens is tagged
 * (checking.ts), so its page's own errors file no bug (the visit
 * answers them) and the funnel counts it apart from a person's.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { asCheck } from '@yaks/browser/visit'
 *
 * equal(asCheck({ url: 'https://x.test/a/', steps: [{ open: 'b' }] }), {
 *   url: 'https://x.test/a/?utm_source=agent-check',
 *   steps: [{ open: 'https://x.test/a/b?utm_source=agent-check' }],
 * })
 * ```
 */
export let asCheck = <V extends { url: string; steps?: Step[] }>(
  visit: V,
): V => ({
  ...visit,
  url: checking(visit.url),
  steps: visit.steps?.map((step) =>
    'open' in step
      ? { ...step, open: checking(new URL(step.open, visit.url).href) }
      : step
  ),
})

/** A preview's capture delay and wait steps use the same bounds. */
export let previewDelay = (value: unknown, at = 'wait'): number => {
  if (
    typeof value == 'number' && Number.isInteger(value) &&
    value >= PREVIEW_WAIT.minimum
  ) {
    return Math.min(value, PREVIEW_WAIT.maximum)
  }
  throw new CallError(
    'arguments',
    `${at} takes ${PREVIEW_WAIT_SPAN} in whole numbers.`,
    `You sent ${
      String(JSON.stringify(value)).slice(0, 200)
    }. ${PREVIEW_WAIT_CAPPED}`,
  )
}

/**
 * A selector as Puppeteer reads it: Playwright's text pseudo-classes, which
 * callers write from habit and `querySelector` throws on, become Puppeteer's
 * `::-p-text`, which matches the same visible text.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { previewSteps, selector } from '@yaks/browser/visit'
 * assertEquals(
 *   selector("button[data-copy]:has-text('Refresh YouTube')"),
 *   "button[data-copy]::-p-text('Refresh YouTube')",
 * )
 * assertEquals(selector('text=Save'), '::-p-text(Save)')
 * assertEquals(selector('#app .go'), '#app .go')
 * assertEquals(
 *   previewSteps([{ tap: 'a:text(Go)' }, { type: 'hi', into: 'input:has-text(x)' }]),
 *   [{ tap: 'a::-p-text(Go)' }, { type: 'hi', into: 'input::-p-text(x)' }],
 * )
 * ```
 */
export let selector = (css: string): string =>
  css.replace(/^text=(.+)$/s, '::-p-text($1)')
    .replace(/(?<!:):(?:has-)?text\(/g, '::-p-text(')

/** The interaction steps accepted by an app preview. A step it cannot read
 * is refused with the actions there are, and a selector holding a Playwright
 * `>>` chain with what to write instead, before any step runs.
 *
 * ```ts
 * import { assertThrows } from '@std/assert'
 * import { previewSteps } from '@yaks/browser/visit'
 * assertThrows(
 *   () => previewSteps([{ click: '#go' }]),
 *   Error,
 *   'Invalid action in steps[0]: a step is {tap: selector}, ',
 * )
 * assertThrows(
 *   () => previewSteps([{ tap: 'li input >> nth=1' }]),
 *   Error,
 *   "steps[0]: `>> nth=` is Playwright's",
 * )
 * ```
 */
export let previewSteps = (value: unknown): Step[] => {
  if (value == null) return []
  let refused = (sent: unknown, at = 'steps') =>
    new CallError(
      'arguments',
      `Invalid action in ${at}: a step is {tap: selector}, ` +
        '{type: text, into?: selector}, {press: key}, ' +
        '{history: "back" | "forward"}, or {wait: milliseconds}.',
      `Received ${String(JSON.stringify(sent)).slice(0, 200)} for ${at}. ` +
        PREVIEW_STEPS_HELP + ' ' + PREVIEW_WAIT_HELP,
    )
  if (!Array.isArray(value)) throw refused(value)
  if (value.length > PREVIEW_STEPS) {
    throw new CallError(
      'arguments',
      `${PREVIEW_STEPS_HELP} You sent ${value.length}.`,
    )
  }
  let word = (v: unknown) => typeof v == 'string' && v.length > 0
  // Refused here: a browser only finds it unreadable after the earlier steps
  // ran and its own wait ran out. `>>>` is Puppeteer's and stays.
  let readable = (css: string, at: string) => {
    let chain = css.match(/(?<!>)>>(?!>)\s*([a-z][a-z-]*=)/i)
    if (!chain) return selector(css)
    throw new CallError(
      'arguments',
      `${at}: \`>> ${
        chain[1]
      }\` is Playwright's, and a preview does not read it.`,
      "A selector is CSS, with :has-text('…') or text=… to match by words. " +
        'It takes the first visible match: to reach another, name what sets it ' +
        'apart, such as its ID or a container (li:nth-child(2) input).',
    )
  }
  return value.map((step, i) => {
    let invalid = () => refused(step, `steps[${i}]`)
    if (!step || typeof step != 'object' || Array.isArray(step)) throw invalid()
    let keys = Object.keys(step)
    if (
      keys.includes('type') &&
      keys.every((key) => key == 'type' || key == 'into') &&
      typeof step.type == 'string' &&
      (!keys.includes('into') || word(step.into))
    ) {
      return step.into
        ? { ...step, into: readable(step.into, `steps[${i}]`) }
        : step
    }
    if (keys.length != 1) throw invalid()
    let [key] = keys
    if (key == 'tap' && word(step.tap)) {
      return { tap: readable(step.tap, `steps[${i}]`) }
    }
    if (key == 'press' && word(step.press)) return step
    if (key == 'history' && ['back', 'forward'].includes(step.history)) {
      return step
    }
    if (key == 'wait') {
      return { wait: previewDelay(step.wait, `steps[${i}].wait`) }
    }
    throw invalid()
  })
}
/** What yak-browser is asked to open. */
export type Visit = {
  url: string
  view: View
  cookies?: Cookie[]
  steps?: Step[]
  /** Browser permissions the page holds as it opens, such as
   * `notifications`: a headless browser turns every ask down, so a page
   * that offers what a permission allows offers nothing without it. */
  allow?: string[]
  /** Whether axe-core checks the page's accessibility (default true). */
  audit?: boolean
  /** Sample a scripted scroll after taking the screenshot, twice when over
   * budget (scroll.ts `steady`). */
  scroll?: boolean
  /** Its steps may be taken again, as a draft's may: they write nothing
   * live. */
  repeatable?: boolean
  /** Skip the final image while still running steps and reading diagnostics. */
  screenshot?: boolean
  /** The document `url` answers with, in place of the one its site serves:
   * a page as a checkout renders it, seen before it deploys. Only the first
   * load of the page is answered so; everything the document asks for, and
   * every page a step goes on to, comes from the site. */
  html?: string
}
export type BrowseVisit = Visit & { mockup?: MockupFile[] }
export type Message = {
  type(): string
  text(): string
  location?(): { url?: string }
}
// Cloudflare's edge answers every host's /cdn-cgi/ paths itself, and adds to
// pages what fetches them (Speed Brain's Speculation-Rules header asks for
// /cdn-cgi/speculation, which a sandboxed page's null origin may not read).
// What the browser says about them is the edge's, never the app's.
let EDGE = /\/cdn-cgi\//
/// edge({ type: () => 'error', text: () => "Access to speculation rules at 'https://a.yaks.app/cdn-cgi/speculation' from origin 'null' has been blocked by CORS policy" }) -> true
/// edge({ type: () => 'error', text: () => 'Failed to load resource', location: () => ({ url: 'https://a.yaks.app/cdn-cgi/speculation' }) }) -> true
/// edge({ type: () => 'log', text: () => 'page ready' }) -> false
export let edge = (m: Message): boolean =>
  EDGE.test(m.text()) || EDGE.test(m.location?.().url ?? '')
/** Whether a document answered with these content security policies runs no
 * script: one of them sandboxes it without `allow-scripts`. Chrome then
 * refuses every timer, frame and observer callback in it, DevTools' own worlds
 * included, and says so on the console. An expression DevTools evaluates still
 * runs, so what is read at once can be read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { scriptless } from './visit.ts'
 * equal(scriptless("sandbox; script-src 'none'"), true)
 * equal(scriptless("default-src 'self'\nsandbox allow-forms"), true)
 * equal(scriptless('sandbox allow-forms allow-scripts'), false)
 * equal(scriptless("script-src 'none'"), false)
 * equal(scriptless(undefined), false)
 * ```
 */
export let scriptless = (policies: string | undefined): boolean =>
  // DevTools joins repeated headers with a newline, HTTP with a comma.
  (policies ?? '').toLowerCase().split(/[,\n]/).some((policy) => {
    let sandbox = policy.split(';').map((d) => d.trim().split(/\s+/))
      .find(([name]) => name == 'sandbox')
    return !!sandbox && !sandbox.includes('allow-scripts')
  })
let BLOCKED = /^Blocked script execution in /
/** An alert, confirm, prompt or beforeunload dialog the page opened. Input
 * waits while one is open, so a step that opens one would never return. */
export type Dialog = {
  type(): string
  message(): string
  dismiss(): Promise<void>
}
export type PageRequest = {
  url(): string
  isNavigationRequest(): boolean
  resourceType?(): string
  frame(): unknown
  failure?(): { errorText: string } | null
  respond(answer: {
    status: number
    contentType: string
    body: string | Uint8Array
  }): Promise<void>
  continue(): Promise<void>
}
type PageResponse = {
  status(): number
  headers?(): Record<string, string>
}
type Events = {
  console: Message
  dialog: Dialog
  domcontentloaded: void
  pageerror: unknown
  error: Error
  request: PageRequest
  requestfailed: PageRequest
  requestfinished: PageRequest
  response: PageResponse & { url(): string; request?(): PageRequest }
}
export type Page = {
  on<Event extends keyof Events>(
    event: Event,
    hear: (value: Events[Event]) => void,
  ): unknown
  setViewport(view: {
    width: number
    height: number
    isMobile?: boolean
    hasTouch?: boolean
  }): Promise<void>
  emulateMediaFeatures(
    features: { name: string; value: string }[],
  ): Promise<void>
  setCookie(...cookies: Cookie[]): Promise<void>
  evaluateOnNewDocument(script: string): Promise<unknown>
  setRequestInterception(on: boolean): Promise<void>
  goto(url: string, options: {
    waitUntil: 'domcontentloaded'
    timeout: number
  }): Promise<{ status(): number } | null>
  goBack(options: { waitUntil: 'domcontentloaded'; timeout: number }): Promise<
    { status(): number } | null
  >
  goForward(
    options: { waitUntil: 'domcontentloaded'; timeout: number },
  ): Promise<
    { status(): number } | null
  >
  createCDPSession(): Promise<Session>
  browser(): {
    targets(): { type(): string; createCDPSession(): Promise<Session> }[]
  }
  browserContext(): {
    overridePermissions(origin: string, permissions: string[]): Promise<void>
  }
  screenshot(options: {
    type: 'png'
    encoding: 'base64'
    optimizeForSpeed?: boolean
  }): Promise<string>
  mainFrame(): unknown
  bringToFront(): Promise<void>
  waitForSelector: Frame['waitForSelector']
  keyboard: {
    sendCharacter(text: string): Promise<void>
    press(key: string): Promise<void>
    down(key: string): Promise<void>
    up(key: string): Promise<void>
  }
  mouse: {
    down(): Promise<void>
    up(): Promise<void>
  }
  touchscreen: {
    touchStart(x: number, y: number): Promise<void>
    touchMove(x: number, y: number): Promise<void>
    touchEnd(): Promise<void>
  }
}
/** An element a step found on the page. `contentFrame` is the document an
 * iframe holds, or null for any other element. */
export type Element = {
  tap(): Promise<void>
  hover(): Promise<void>
  focus(): Promise<void>
  contentFrame(): Promise<Frame | null>
}
/** A document steps can look in: a frame's. */
export type Frame = {
  waitForSelector(
    selector: string,
    options: { timeout: number; visible: true; signal?: AbortSignal },
  ): Promise<Element | null>
  evaluate(expression: string): Promise<unknown>
}
export type Session = {
  // deno-lint-ignore no-explicit-any
  send(method: any, params?: Record<string, unknown>): Promise<any>
  // deno-lint-ignore no-explicit-any
  on(event: any, hear: (said: any) => void): unknown
}
/**
 * A browser to open, acquired as a session and then connected to, and the
 * audit's script to run in its page.
 */
export type Browsing = Omit<Sessions<Browser>, 'acquire'> & {
  /** A `lab` session is the one kind of Cloudflare's browser that draws WebGL,
   * on the CPU. It is experimental, so a preview asks for one only once its
   * page was refused WebGL; a visit that isn't a preview always does. */
  acquire(
    signal: AbortSignal,
    keepAlive: number,
    lab: boolean,
  ): Promise<string>
  axe: Axe
}
export type Browser = {
  newPage(): Promise<Page>
}

/** Where a preview's time went, rendered or refused; `waited` is the part
 * of `page` spent in the waits the visit asked for: its own waits, and a
 * step's whole wait for an element that never showed. */
export type BrowserTiming = {
  opening: number
  page: number
  diagnostics: number
  waited: number
}

/** A rendered page, and the browser time it took. */
export type Rendered = {
  image: string
  /** The screenshots its `shot` steps took, in order, and a recording's
   * frames after them. */
  shots: { name: string; image: string }[]
  /** How long a recording ran, in ms from its first frame. */
  recorded?: number
  /** The page's visible text, its start and end within `TEXT` characters. */
  text: string
  elements?: string[]
  console: { type: string; text: string }[]
  /** What each `eval` step came to, in order, as JSON or the error it
   * threw. */
  evaluated?: string[]
  /** The dialogs the page opened, each dismissed as it opened: a confirm
   * answers false and a prompt null. */
  dialogs: { type: string; message: string }[]
  errors: string[]
  status: number
  /** The document or one of its data requests was still loading at capture. */
  loading?: 'document' | 'data'
  browserTiming?: BrowserTiming
  /** The accessibility check, unless the visit asked for none. */
  accessibility?: Checked
  /** The browser ran out of time reading diagnostics; earlier reads remain. */
  diagnosticsIncomplete?: string
  /** How long the page took to load, and each move a step made in place
   * (`timeline`). */
  timings?: Timing[]
  scroll?: Scroll
  /** How the page fits its window's width, with the accessibility check. */
  fit?: Fit
  duration: number
  /** A preview whose WebGL was drawn on the CPU, in a lab session. */
  softwareGL?: true
}
/** One load or move on the page, in milliseconds: `load` is the document's
 * first, from asking to its content loaded; `yak-page` a move between
 * pages in place (@yaks/web/navigate), from the click to the frame that
 * drew it, and `yak-press` from such a click to the frame that first showed
 * it; `fetched` the server's time on every page the navigator fetched;
 * `frame` a long animation frame: its `render` and `layout` at its end, and
 * its longest scripts, each with the style and layout it forced. `parts`
 * says where the time went, `server` what the answer's `Server-Timing` said.
 * They come in the order they happened. */
export type Timing = {
  name: string
  url: string
  ms: number
  parts: Record<string, number | string>
  server: Record<string, number>
}

// The page's own timeline, read in the audit's world: the document's load,
// every `yak-page` measure, each with the server's word on its answer, and
// each long frame (a `frame`), saying how much of it was style and layout and
// which scripts held it, with the style and layout each forced. Written as
// the script it runs, since a bundler's helpers would not come along with a
// function's own text. It waits for nothing: a page drawn on the CPU can hold
// its thread, and the callbacks queued behind it, past the read's deadline. A
// document that runs no script is not asked for its long frames.
let timeline = (scripts: boolean) =>
  `(() => {
  let round = (n) => Math.round(n * 10) / 10
  let server = (url) => {
    let last = performance.getEntriesByName(url)
      .findLast((e) => e.serverTiming?.length)
    return Object.fromEntries(
      (last?.serverTiming ?? []).map((t) => [t.name, round(t.duration)]))
  }
  let kb = (n) => round(n / 1024)
  let out = []
  let load = performance.getEntriesByType('navigation')[0]
  let paint = performance.getEntriesByName('first-contentful-paint')[0]
  if (load) out.push({
    name: 'load',
    url: load.name,
    ms: round(load.domContentLoadedEventEnd),
    parts: {
      dns: round(load.domainLookupEnd - load.domainLookupStart),
      connect: round(load.connectEnd - load.connectStart),
      wait: round(load.responseStart - load.requestStart),
      read: round(load.responseEnd - load.responseStart),
      kb: kb(load.encodedBodySize),
      build: round(load.domContentLoadedEventEnd - load.responseEnd),
      ...load.activationStart ? { activation: round(load.activationStart) } : {},
      ...paint ? { paint: round(paint.startTime) } : {},
    },
    server: server(load.name),
  })
  // What the page fetched to draw and run, by kind: how many files, their
  // bytes over the wire, how many held the first paint, and when the last
  // of them arrived.
  let kinds = { css: /[.]css$/, js: /[.]m?js$/, font: /[.](woff2?|ttf|otf)$/ }
  let files = performance.getEntriesByType('resource')
  for (let [kind, test] of Object.entries(kinds)) {
    let of = files.filter((e) => test.test(new URL(e.name).pathname))
    if (!of.length) continue
    out.push({
      name: kind,
      url: location.href,
      ms: round(Math.max(...of.map((e) => e.responseEnd))),
      parts: {
        files: of.length,
        kb: kb(of.reduce((n, e) => n + e.encodedBodySize, 0)),
        cached: of.filter((e) => e.transferSize == 0).length,
        blocking: of.filter((e) => e.renderBlockingStatus == 'blocking').length,
      },
      server: {},
    })
  }
  // A late last byte and a long request can be different files. On a slow
  // open name both, and split their time at request start and first byte.
  let scripts = files.filter((e) => {
    let url = new URL(e.name)
    return url.origin === new URL(location.href).origin && kinds.js.test(url.pathname)
  })
  if (load && (!load.domContentLoadedEventEnd || load.domContentLoadedEventEnd > 10000) ||
      scripts.some((e) => e.responseEnd > 10000)) {
    let last = scripts.toSorted((a, b) => b.responseEnd - a.responseEnd).slice(0, 3)
    let longest = scripts.toSorted((a, b) => b.duration - a.duration)[0]
    for (let e of new Set(longest ? [...last, longest] : last)) {
      out.push({
        name: 'script',
        url: new URL(e.name).pathname,
        ms: round(e.responseEnd),
        parts: {
          start: round(e.startTime),
          ...(e.requestStart > 0 ? { beforeRequest: round(e.requestStart - e.startTime) } : {}),
          ...(e.responseStart > 0 && e.requestStart > 0 ? { wait: round(e.responseStart - e.requestStart) } : {}),
          ...(e.responseStart > 0 ? { read: round(e.responseEnd - e.responseStart) } : {}),
          ...(e.workerStart > 0 ? { workerStart: round(e.workerStart) } : {}),
          ...(e.nextHopProtocol ? { protocol: e.nextHopProtocol } : {}),
          bytes: e.transferSize,
        },
        server: server(e.name),
      })
    }
  }
  // As in the open report, both the mark and the first paint must have happened.
  let usable = performance.getEntriesByName('yak-usable')[0]
  let picture = performance.getEntriesByName('yak-picture-paint')[0]
  let fresh = performance.getEntriesByName('yak-open-server')[0]
  let firstPaint = (picture ?? paint)?.startTime ?? 0
  if (picture) out.push({
    name: 'picture',
    url: location.href,
    ms: round(picture.startTime),
    parts: fresh ? { wait: round(fresh.detail) } : {},
    server: {},
  })
  if (usable) out.push({
    name: 'usable',
    url: location.href,
    ms: round(Math.max(usable.startTime, firstPaint)),
    parts: {
      ...usable.detail,
      ...usable.startTime < firstPaint ? { ready: round(usable.startTime) } : {},
    },
    server: {},
  })
  // When the page reached its final layout, and what moved after its first
  // paint (open-script.ts \`settleProgram\`).
  let settled = performance.getEntriesByName('yak-settled')[0]
  if (settled) out.push({
    name: 'settled',
    url: location.href,
    ms: round(settled.startTime),
    parts: {
      moved: settled.detail?.moved ?? 0,
      ...Object.fromEntries((settled.detail?.moves ?? []).map((m, i) =>
        ['move' + (i + 1), m.what + ' ' + m.by + 'px at ' + m.at])),
    },
    server: {},
  })
  // The pages the navigator fetched (its yak-fetch marks), how many of
  // them ahead, and the server's time on them all: the load its looking
  // ahead puts on the server.
  let asked = performance.getEntriesByName('yak-fetch')
  if (asked.length) {
    let fetches = performance.getEntriesByType('resource')
      .filter((e) => e.initiatorType == 'fetch')
    let took = (m) => {
      let e = fetches.find((e) =>
        e.name == m.detail.url && e.startTime >= m.startTime - 1
      )
      return e?.serverTiming?.find((t) => t.name == 'total')?.duration ?? 0
    }
    out.push({
      name: 'fetched',
      url: location.href,
      ms: round(asked.reduce((n, m) => n + took(m), 0)),
      parts: {
        pages: asked.length,
        ahead: asked.filter((m) => m.detail.ahead).length,
      },
      server: {},
    })
  }
  let moves = [
    ...performance.getEntriesByName('yak-press'),
    ...performance.getEntriesByName('yak-page'),
    ...performance.getEntriesByName('yak-interaction'),
  ].sort((a, b) => a.startTime - b.startTime)
  for (let m of moves) {
    let { url = '', elapsed = m.duration, ...parts } = m.detail ?? {}
    out.push({
      name: m.name,
      url: String(url),
      ms: round(elapsed),
      startTime: m.startTime,
      parts: Object.fromEntries(Object.entries(parts)
        .map(([k, v]) => [k, typeof v == 'number' ? round(v) : v])),
      server: server(String(url)),
    })
  }
  let frames = []
  if (!(${!scripts} || typeof PerformanceObserver == 'undefined' ||
    !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame'))) {
    // \`observe\` fills the observer's queue with the buffered frames itself.
    let seen = new PerformanceObserver(() => {})
    seen.observe({ type: 'long-animation-frame', buffered: true })
    frames = seen.takeRecords()
    seen.disconnect()
  }
  // A script's address can be a data: URL the page built, megabytes long, and
  // so can its invoker: each is cut before anything copies it.
  let file = (url) =>
    url.slice(url.lastIndexOf('/') + 1).slice(0, 200).split('?')[0]
  for (let f of frames) {
    let end = f.startTime + f.duration
    let scripts = [...f.scripts]
      .sort((a, b) => b.duration - a.duration).slice(0, 4)
    out.push({
      name: 'frame',
      url: location.href,
      ms: round(f.duration),
      startTime: f.startTime,
      parts: {
        at: round(f.startTime),
        render: round(end - (f.renderStart || end)),
        layout: round(end - (f.styleAndLayoutStart || end)),
        ...Object.fromEntries(scripts.map((s, i) => [
          'script' + (i + 1),
          [
            (s.invoker || '').slice(0, 200),
            (s.sourceFunctionName || '?') + '@' + file(s.sourceURL || '') +
            ':' + s.sourceCharPosition,
            round(s.duration) + 'ms',
            'forced ' + round(s.forcedStyleAndLayoutDuration) + 'ms',
          ].join(' ').slice(0, 500),
        ])),
      },
      server: {},
    })
  }
  return out.sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0))
    .map(({ startTime, ...t }) => t)
})()`

/** A render that failed, and the browser time it held all the same. */
export type Fault = {
  failed: string
  stack?: string
  timeout?: boolean
  /** an observer was told of it (@yaks/outside), so it is not reported */
  counted?: boolean
}
export type Failed = Fault & {
  duration: number
  browserTiming?: BrowserTiming
  refusal?: string
  /** When `failed` includes caller-only detail, the first part for reporting. */
  refusalSummary?: string
}
export type Reply = (Rendered | Failed) & { faults?: Fault[] }
export type Result = (Omit<Rendered, 'image' | 'shots'> | Failed) & {
  faults?: Fault[]
}
export type BrowseFrame =
  | { kind: 'reset' }
  | { kind: 'progress'; stage: string; ms: number }
  | { kind: 'shot'; name: string }
  | { kind: 'result'; result: Result }

let failure = (e: unknown): Fault => ({
  failed: e instanceof Error ? e.message : String(e),
  stack: e instanceof Error ? e.stack : undefined,
  timeout: e instanceof BrowserTimeout || undefined,
  counted: heard(e) || undefined,
})

let message = (error: unknown) => {
  if (!(error instanceof Error)) return String(error).slice(0, 2000)
  let { message, stack } = error
  // Puppeteer can rewrite a protocol error's message after capturing the stack.
  return (stack?.includes(message)
    ? stack
    : [message, stack].filter(Boolean).join('\n'))
    .slice(0, 2000)
}

// Chrome's replies when it cannot copy an expression's value out of the page:
// one that refers to itself or nests too deep, such as an element or `window`.
let UNCOPIED = [
  'Object reference chain is too long',
  "Object couldn't be returned by value",
]
let uncopied = (e: unknown) =>
  e instanceof Error && 'originalMessage' in e &&
  UNCOPIED.includes(String(e.originalMessage))

// What `expression` came to in the page's own world, as JSON, or the error
// it threw. The expression is the caller's: one that does not settle within
// `ms` (a promise nothing resolves, a loop that holds the page's thread) is
// stopped where it runs, and one whose value has no JSON is refused by Chrome.
// Each says so on its line, and the visit goes on.
let evaluate = async (
  page: Page,
  expression: string,
  time: Clock,
  ms: number,
) => {
  let cdp = await page.createCDPSession()
  let cancel = () => {}
  let late = new Promise<undefined>((done) => {
    cancel = time.after(ms, () => {
      done(undefined)
      cdp.send('Runtime.terminateExecution').catch(() => {})
    })
  })
  let sent = cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  sent.catch(() => {})
  let answer
  try {
    answer = await Promise.race([sent, late])
  } catch (e) {
    if (!uncopied(e)) throw e
    return 'error: the value refers to itself or nests too deep to return as JSON; return the plain fields you need'
  } finally {
    cancel()
  }
  if (!answer) return `error: did not settle within ${ms / 1000} seconds`
  let { result, exceptionDetails } = answer
  if (exceptionDetails) {
    return clip(
      `error: ${
        exceptionDetails.exception?.description?.split('\n')[0] ??
          exceptionDetails.text
      }`,
      EVALUATED,
    )
  }
  return clip(JSON.stringify(result.value) ?? 'undefined', EVALUATED)
}

/** How many characters of each `eval` step's answer a visit carries. */
export let EVALUATED = 100_000

// The audit runs in its own JavaScript world over the page's DOM, so what a
// page adds to its globals and prototypes never reaches axe-core.
let isolated = async (page: Page, signal?: AbortSignal) => {
  let cdp = await page.createCDPSession()
  signal?.throwIfAborted()
  let { frameTree } = await cdp.send('Page.getFrameTree')
  signal?.throwIfAborted()
  let { executionContextId } = await cdp.send('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id,
    worldName: 'audit',
  })
  return {
    evaluate: async (expression: string) => {
      let { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
        expression,
        contextId: executionContextId,
        awaitPromise: true,
        returnByValue: true,
      })
      if (exceptionDetails) {
        throw new Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        )
      }
      return result.value
    },
  }
}

export let CHECK = 10_000
export let READ = 2_500
// CPU-drawn WebGL can delay each DevTools read by a frame.
export let DRAWN_READ = 10_000
// The most a browse visit's work may take, its steps and the pages they open.
export let BROWSE_MOST = 5 * 60_000
/** The most a browse visit's waits may add up to, beside its work. The two
 * together stay within the twenty minutes Cloudflare keeps a browser alive. */
export let BROWSE_WAIT = 5 * 60_000
/** How long an `until` step waits unless it names its own time. */
export let UNTIL = 60_000
// Puppeteer holds one DevTools command open for as long as it waits for an
// element, and gives up on any command after three minutes. A longer wait is
// taken in turns of this length.
let TURN = 60_000
// Allow time for the service binding and serialization outside the visit.
export let BROWSE_REPLY = OPEN + MOST + DRAWN_READ + RELEASE + 2_500

/** Browse accepts steps as JSON. Check waits before using them in a timer:
 * a selector (or another non-number) can turn the whole deadline into NaN. */
export let checkBrowseWaits = (
  view: Partial<View> | undefined,
  steps: Step[] | undefined,
) => {
  let check = (at: string, ms: number) => {
    if (!Number.isFinite(ms) || ms < 0) {
      throw new CallError('arguments', `${at} takes nonnegative milliseconds.`)
    }
  }
  if (view?.wait !== undefined) check('wait', view.wait)
  if (steps === undefined) return
  if (!Array.isArray(steps)) {
    throw new CallError('arguments', 'steps takes an array of browser steps.')
  }
  for (let [i, step] of steps.entries()) {
    if (!step || typeof step != 'object' || Array.isArray(step)) {
      throw new CallError('arguments', `steps[${i}] takes a browser step.`)
    }
    if ('wait' in step) check(`steps[${i}].wait`, step.wait)
    if ('until' in step) {
      if (typeof step.until != 'string' || !step.until) {
        throw new CallError(
          'arguments',
          `steps[${i}].until takes a selector, or text=… for words.`,
        )
      }
      if (step.within !== undefined) check(`steps[${i}].within`, step.within)
    }
    if ('code' in step) {
      if (
        typeof step.code != 'string' || !step.code.includes('@') ||
        (step.into !== undefined &&
          (typeof step.into != 'string' || !step.into))
      ) {
        throw new CallError(
          'arguments',
          `steps[${i}].code takes the address the sign-in letter goes to, and into a selector.`,
        )
      }
      if (step.within !== undefined) check(`steps[${i}].within`, step.within)
      if (
        steps.findIndex((s) => s && typeof s == 'object' && 'code' in s) != i
      ) {
        throw new CallError(
          'arguments',
          `steps[${i}]: a visit takes one code step.`,
        )
      }
    }
    if (
      'in' in step &&
      (typeof step.in != 'string' || !step.in ||
        !['tap', 'hover', 'type', 'clear', 'until', 'code'].some((k) =>
          k in step
        ))
    ) {
      throw new CallError(
        'arguments',
        `steps[${i}].in takes a frame's selector, on a tap, hover, type, clear, until or code step.`,
      )
    }
  }
}

/** The permissions a visit's page can hold, by the names the browser knows. */
export let PERMISSIONS = [
  'geolocation',
  'midi',
  'midi-sysex',
  'notifications',
  'camera',
  'microphone',
  'background-sync',
  'ambient-light-sensor',
  'accelerometer',
  'gyroscope',
  'magnetometer',
  'accessibility-events',
  'clipboard-read',
  'clipboard-write',
  'clipboard-sanitized-write',
  'payment-handler',
  'persistent-storage',
  'idle-detection',
]

/**
 * The permissions asked for, each one the browser knows; a site or anything
 * else is the caller's mistake.
 *
 * ```ts
 * import { assertEquals, assertThrows } from '@std/assert'
 * import { browsePermissions } from '@yaks/browser/visit'
 * assertEquals(browsePermissions(['notifications', 7]), ['notifications'])
 * assertThrows(
 *   () => browsePermissions(['checkout.stripe.com']),
 *   Error,
 *   'allow names browser permissions, not checkout.stripe.com',
 * )
 * ```
 */
export let browsePermissions = (asked: unknown): string[] => {
  let allow = Array.isArray(asked)
    ? asked.filter((p): p is string => typeof p == 'string')
    : []
  let unknown = allow.find((p) => !PERMISSIONS.includes(p))
  if (unknown !== undefined) {
    throw new CallError(
      'arguments',
      `allow names browser permissions, not ${unknown.slice(0, 100)}.`,
      `A permission is one of ${PERMISSIONS.join(', ')}.`,
    )
  }
  return allow
}

let stepWait = (step: Step) =>
  'wait' in step
    ? Math.max(0, step.wait)
    : 'until' in step || 'code' in step
    ? Math.max(0, step.within ?? UNTIL)
    : 0

export let waiting = (
  { view, steps = [] }: Pick<Visit, 'view' | 'steps'>,
): number =>
  Math.max(0, view.wait, view.settle ? DATA : 0) +
  steps.reduce((ms, step) => ms + stepWait(step), 0)

/** How long a visit's load, steps and screenshots may take, its planned
 * waits aside: each step its own time, so a long walk through a page is not
 * cut short partway, and a look (no audit) its longer load. The browse door
 * refuses a visit past {@link BROWSE_MOST}; an app_preview takes six steps at
 * most.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { allowed, RENDER, STEP } from '@yaks/browser/visit'
 * let taps = Array.from({ length: 30 }, () => ({ tap: 'button' }))
 * assertEquals(allowed({ steps: taps }), RENDER + 30 * STEP)
 * ```
 */
export let allowed = (
  { steps = [], audit, repeatable }: Pick<
    Visit,
    'steps' | 'audit' | 'repeatable'
  >,
  lab = audit === false,
): number =>
  RENDER + loadTime(lab, repeatable) - LOAD + steps.length * STEP +
  steps.filter((s) => 'open' in s).length * loadTime(lab, repeatable)

/** How long the kernel waits for yak-browser to answer a browse visit: the
 * browser's opening, the visit's work and waits, and the reply's way back. */
export let browseReply = (visit: Pick<Visit, 'view' | 'steps'>): number =>
  BROWSE_REPLY + waitRoom({ ...visit, audit: false }) +
  Math.max(0, allowed({ ...visit, audit: false }) - MOST)

/** The time a visit's planned waits get of their own, after the page loads
 * and between its steps, beside the time {@link allowed} its work. */
export let waitRoom = (
  visit: Pick<Visit, 'view' | 'steps' | 'audit'>,
): number =>
  Math.min(visit.audit === false ? BROWSE_WAIT : MOST, waiting(visit))

/** How long a visit may take in the browser: its work and its waits. */
export let visitTime = (
  visit: Pick<Visit, 'view' | 'steps' | 'audit' | 'repeatable'>,
  lab?: boolean,
): number => allowed(visit, lab) + waitRoom(visit)

/** Render time reserved for a preview, including its accessibility check. */
export let previewTime = (visit: Visit, lab?: boolean): number =>
  visitTime(visit, lab) + CHECK + (lab ? DRAWN_READ : READ) +
  (visit.scroll ? 2 * SCROLL_READ : 0)

/** Allow time for the binding, opening a browser, and cleanup too, and for
 * the second visit a page that draws WebGL takes, and for one of them taken
 * again because its draft was being built. */
export let previewReply = (visit: Visit): number =>
  PREPARING + OPEN + previewTime(visit) + RELEASE +
  2 * (OPEN + previewTime(visit, true) + RELEASE) + 2_500

// How long a push waits for DevTools to name the site's service workers.
let REGISTERED = 2_000

let LOAD = 10_000
// A lab session waits longer: a 3D game that draws while it starts draws on
// the CPU there, and Mossvale's startup took 18 s.
let LAB_LOAD = 45_000
// A draft's link holds a request for up to 10 s while it builds, then answers
// that it is not ready. A shorter load would end before hearing that.
let DRAFT_LOAD = 15_000
let loadTime = (lab: boolean, draft = false) =>
  lab ? LAB_LOAD : draft ? DRAFT_LOAD : LOAD

// A standard session answers null for a WebGL context, and the page says so
// here, on its console, for the visit to take to a lab session.
let NO_WEBGL = 'yak: this browser refused a WebGL context'
let WEBGL_PROBE = `for (let Canvas of [HTMLCanvasElement, OffscreenCanvas]) {
  let get = Canvas.prototype.getContext
  let say = console.debug.bind(console)
  Canvas.prototype.getContext = function (kind, ...rest) {
    let context = get.call(this, kind, ...rest)
    if (!context && String(kind).includes('webgl')) say('${NO_WEBGL}')
    return context
  }
}`
class NoWebGL extends Error {}

// A loop keeps the `requestAnimationFrame` it started with, as `frameLoop` in
// @yaks/stage does, so replacing the global later would not stop it. A lab
// preview's page gets one that can be stopped (STILL), before its scripts run.
let STOPPABLE = `{
  let ask = globalThis.requestAnimationFrame
  let still = false
  if (ask) {
    globalThis.requestAnimationFrame = (frame) =>
      still ? 0 : ask.call(globalThis, frame)
    globalThis.yakStill = () => still = true
  }
}`

// How long a preview goes on asking for a draft that answers 202 with a
// Retry-After, from the first such answer: its link while a build runs. A
// deploy can land between the build app_preview waited for and the browser's
// request, and a write to the draft reloads the open page into the new build.
// The visit that starts within it is given its whole time.
let PREPARING = 30_000

// The page is not there yet, and says to ask again in `after` ms.
class Preparing extends Error {
  constructor(readonly after: number) {
    super('The page is still being prepared')
  }
}

let waitExpired = (summary: string, detail?: string) =>
  new CallError('browser_wait_expired', summary, detail)

let skipped = (steps: Step[], at: number) =>
  steps.slice(at).map((step, i) =>
    `Step ${at + i + 1} (${
      'type' in step ? 'type' : Object.keys(step).find((k) => k != 'in')
    }) was not run.`
  ).join('\n')

// What a page draws and runs with. Its icon, manifest, pings and sockets
// change nothing a capture shows.
let DRAWN = new Set([
  'document',
  'stylesheet',
  'script',
  'font',
  'image',
  'media',
  'fetch',
  'xhr',
])

/** A settling wait of at most `most` ms, or `longest` while the page's data is
 * still coming, answering how long it took. */
type Settle = (
  most: number,
  longest: number,
  signal: AbortSignal,
) => Promise<number>

// Heard from before the page loads, so the requests of its load count. The
// wait lasts QUIET at least, from its start or the last request that ended.
let settling = (
  page: Page,
  time: Clock,
  data: ReadonlySet<PageRequest>,
): Settle => {
  let open = new Set<PageRequest>()
  let last = time.now()
  let moved = () => {}
  let heard = () => {
    last = time.now()
    moved()
  }
  page.on('request', (asked) => {
    if (!DRAWN.has(asked.resourceType?.() ?? '')) return
    open.add(asked)
    heard()
  })
  let ended = (asked: PageRequest) => {
    if (open.delete(asked)) heard()
  }
  page.on('requestfinished', ended)
  page.on('requestfailed', ended)
  return (most, longest, signal) =>
    new Promise((done) => {
      let start = time.now()
      let cancel = () => {}
      let awaiting = false
      // When the data the wait held for came, which the page has yet to draw.
      let came = -Infinity
      let check = () => {
        cancel()
        let now = time.now()
        if (awaiting && !data.size) came = now
        awaiting = data.size > 0
        let cap = awaiting ? longest : Math.max(most, came + QUIET - start)
        let quiet = open.size ? Infinity : Math.max(last, start) + QUIET
        let end = Math.min(start + Math.min(cap, longest), quiet)
        if (now < end && !signal.aborted) {
          cancel = time.after(end - now, check)
          return
        }
        moved = () => {}
        signal.removeEventListener('abort', check)
        done(now - start)
      }
      moved = check
      signal.addEventListener('abort', check, { once: true })
      check()
    })
}

// A planned wait, answering how long it took: all of `ms`, or until the page
// settles within it.
let pause = (
  ms: number,
  stage: string,
  left: number,
  signal: AbortSignal,
  time: Clock,
  later?: () => string,
  settle?: Settle,
): Promise<number> => {
  if (ms >= left) {
    throw waitExpired(
      `${stage} asks to wait ${ms} ms, which exceeds the remaining browser visit time. Shorten the wait or split the visit.`,
      later?.(),
    )
  }
  return settle
    ? settle(ms, Math.max(ms, Math.min(DATA, left - READ)), signal)
    : sleep(ms, signal, time).then(() => ms)
}

let said = (step: Step) => JSON.stringify(step).slice(0, 200)

/** The sign-in code the visit's caller sent it, or null while none has come. */
export type Codes = () => Promise<string | null>
let CODE_POLL = 1_000

// The code as soon as the caller has sent it, or null after `most` ms.
let codeSent = async (
  codes: Codes,
  most: number,
  signal: AbortSignal,
  time: Clock,
) => {
  let end = time.now() + most
  for (;;) {
    let code = await codes()
    signal.throwIfAborted()
    if (code) return code
    let left = end - time.now()
    if (left <= 0) return null
    await sleep(Math.min(CODE_POLL, left), signal, time)
    signal.throwIfAborted()
  }
}

// Hover moves the mouse to the element's visible point. Chrome receives its
// reply before the press, and the press before release. Sending all three
// together can close a Cloudflare browser's connection on link navigation.
let click = async (page: Page, el: Element, signal: AbortSignal) => {
  await el.hover()
  signal.throwIfAborted()
  await page.mouse.down()
  signal.throwIfAborted()
  await page.mouse.up()
}

// One step, on a page laid out at `view`. A finger's swipe moves in ten
// stages so a page's touchmove handlers see it travel.
let taken = async (
  page: Page,
  view: View,
  step: Step,
  find: (
    selector: string,
    action: string,
    frame?: string,
    most?: number,
  ) => Promise<Element>,
  signal: AbortSignal,
  go: ReturnType<typeof navigating>['go'],
) => {
  // A link can open a foreground tab. Keep acting on the visit's original
  // tab, where Puppeteer's viewport observer and input need it visible.
  await page.bringToFront()
  signal.throwIfAborted()
  if ('until' in step) {
    await find(step.until, 'watching', step.in, step.within ?? UNTIL)
    return
  }
  if ('tap' in step) {
    let el = await find(step.tap, view.touch ? 'tapping' : 'clicking', step.in)
    signal.throwIfAborted()
    return view.touch ? el.tap() : click(page, el, signal)
  }
  if ('hover' in step) {
    let el = await find(step.hover, 'hovering over', step.in)
    signal.throwIfAborted()
    return el.hover()
  }
  if ('type' in step) {
    if (step.into) {
      let el = await find(step.into, 'typing into', step.in)
      signal.throwIfAborted()
      await el.focus()
      signal.throwIfAborted()
    }
    // Insert text in one browser command. Individual keys use the press step.
    if (step.type) await page.keyboard.sendCharacter(step.type)
    return
  }
  if ('clear' in step) {
    let el = await find(step.clear, 'clearing', step.in)
    signal.throwIfAborted()
    await el.focus()
    signal.throwIfAborted()
    await page.keyboard.down('Control')
    signal.throwIfAborted()
    await page.keyboard.press('a')
    signal.throwIfAborted()
    await page.keyboard.up('Control')
    signal.throwIfAborted()
    return page.keyboard.press('Backspace')
  }
  if ('press' in step) return page.keyboard.press(step.press)
  if ('history' in step) {
    let move: 'goBack' | 'goForward' = step.history == 'back'
      ? 'goBack'
      : 'goForward'
    await go(() => page[move]({ waitUntil: 'domcontentloaded', timeout: LOAD }))
    return
  }
  if ('swipe' in step) {
    let [x1, y1, x2, y2] = step.swipe
    await page.touchscreen.touchStart(x1, y1)
    for (let i = 1; i <= 10; i++) {
      signal.throwIfAborted()
      await page.touchscreen.touchMove(
        x1 + (x2 - x1) * i / 10,
        y1 + (y2 - y1) * i / 10,
      )
    }
    signal.throwIfAborted()
    return page.touchscreen.touchEnd()
  }
  if ('keyboard' in step) return page.setViewport(viewport(view, step.keyboard))
  throw new Error(`no such step: ${said(step)}`)
}

// The first visible match is the one a person can interact with.
let shown = async (
  where: Pick<Frame, 'waitForSelector'>,
  selector: string,
  most: number,
  signal: AbortSignal,
  time: Clock,
) => {
  let end = time.now() + most
  while (true) {
    let left = end - time.now()
    if (left <= 0) return null
    let timeout = Math.min(TURN, left)
    try {
      return await where.waitForSelector(selector, {
        timeout,
        visible: true,
        signal,
      })
    } catch (e) {
      // Puppeteer's WaitTask deadline, which waitForSelector wraps with context.
      if (
        !(e instanceof Error &&
          e.message.includes(`Waiting failed: ${timeout}ms exceeded`))
      ) throw e
      if (timeout == left) return null
    }
  }
}

// A slower phone's processor and network, and a first open's empty cache,
// set through the page's DevTools session before it loads.
let throttled = async (page: Page, view: View, url: string) => {
  if (!view.cpu && !view.network && !view.cold) return
  let cdp = await page.createCDPSession()
  if (view.cold) {
    await cdp.send('Network.clearBrowserCache')
    await cdp.send('Storage.clearDataForOrigin', {
      origin: new URL(url).origin,
      storageTypes: 'cache_storage,indexeddb,service_workers,local_storage',
    })
  }
  if (view.cpu) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: view.cpu })
  }
  let net = view.network && NETWORKS[view.network]
  if (net) {
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: net.latency,
      downloadThroughput: net.down,
      uploadThroughput: net.up,
    })
  }
}

// The page's network, and its service workers', which DevTools sets apart.
let network = async (page: Page, view: View, offline: boolean) => {
  let net = view.network && NETWORKS[view.network]
  let workers = page.browser().targets()
    .filter((t) => t.type() == 'service_worker')
  for (let cdp of [page, ...workers].map((t) => t.createCDPSession())) {
    let session = await cdp
    await session.send('Network.enable')
    await session.send('Network.emulateNetworkConditions', {
      offline,
      latency: net ? net.latency : 0,
      downloadThroughput: net ? net.down : -1,
      uploadThroughput: net ? net.up : -1,
    })
  }
}

// A message pushed to every service worker of the page's site, as its push
// service would deliver it.
let push = async (page: Page, origin: string, said: unknown) => {
  let cdp = await page.createCDPSession()
  let ids = new Set<string>()
  // DevTools names the registrations once it has answered being enabled.
  let named = Promise.withResolvers<void>()
  let none = setTimeout(named.resolve, REGISTERED)
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    for (let r of registrations) {
      if (!r.isDeleted && new URL(r.scopeURL).origin == origin) {
        ids.add(r.registrationId)
        named.resolve()
      }
    }
  })
  await cdp.send('ServiceWorker.enable')
  await named.promise
  clearTimeout(none)
  if (!ids.size) {
    throw new CallError(
      'browser_no_service_worker',
      `No service worker is registered at ${origin} to push to: open a page that registers one, and wait for it, before the push step.`,
    )
  }
  for (let registrationId of ids) {
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin,
      registrationId,
      data: JSON.stringify(said),
    })
  }
}

let viewport = (view: View, keyboard = 0) => ({
  width: view.width,
  height: Math.max(1, view.height - Math.max(0, keyboard)),
  ...view.touch ? { isMobile: true, hasTouch: true } : {},
})

/** How much of a page's visible text a render carries. */
export let TEXT = 6000

// Like the timeline, this is sent to the page as source. Keep the first third
// and last two thirds so a long chat or feed includes its newest lines.
let pageText = (most: number) =>
  `(() => {
  let text = document.body?.innerText ?? ''
  let most = ${most}
  if (text.length <= most) return text
  let head = Math.floor(most / 3)
  return text.slice(0, head) + '\\n… ' + (text.length - most) +
    ' characters left out …\\n' + text.slice(head - most)
})()`

type Finding = {
  page: Page
  steps: Step[]
  at: number
  selector: string
  /** The frame the selector is read in, once it was found. */
  frame?: { name: string; page: Frame }
  path: string
  since: number
  /** The most this wait may take, in ms. */
  most: number
  problems: string[]
  /** Whether the session is a lab one, whose page may be drawn on the CPU. */
  lab: boolean
}

// Keep the route useful without carrying request queries or preview codes.
let sameOriginPath = (origin: string, address: string) => {
  let url = URL.parse(address)
  if (url?.origin == origin && !EDGE.test(url.pathname)) {
    return url.pathname.replace(/\/~[^/]+/g, '/~<preview>')
  }
}
class ElementWaitExpired extends Error {}

// These snippets run in the isolated world. Use rendered labels without
// copying markup, form values or link destinations.
let visibleElement = `
  let visible = (el) => el.getClientRects().length &&
    getComputedStyle(el).visibility === 'visible'
  let name = (el) => [
    el.localName,
    el.id ? '#' + CSS.escape(el.id) : '',
    ...Array.from(el.classList).slice(0, 4).map(c => '.' + CSS.escape(c)),
    ...el.getAttributeNames().filter(a => a.startsWith('data-'))
      .slice(0, 4).map(a => '[' + CSS.escape(a) + ']')
  ].join('').slice(0, 120)
`

// Why a matched element is hidden: the outermost box-less element holding it
// (itself or an ancestor) and what removes its box, or its visibility.
let hiddenElement = `
  let hiding = (el) => {
    if (el.getClientRects().length) {
      return name(el) + ' (visibility: ' + getComputedStyle(el).visibility + ')'
    }
    let outer = el
    while (outer.parentElement && outer.parentElement !== document.body &&
      !outer.parentElement.getClientRects().length) outer = outer.parentElement
    let cause = outer.hasAttribute('hidden') ? 'hidden attribute'
      : getComputedStyle(outer).display === 'none' ? 'display: none'
      : 'no layout box'
    return name(el) + (outer === el ? '' : ' inside ' + name(outer)) +
      ' (' + cause + ')'
  }
`

let pageElements = (textHint = '') =>
  `(() => {
  ${visibleElement}
  let control = 'button, input, select, textarea, a[href], [role="button"], [role="combobox"], [role="tab"], [role="menuitem"]'
  let label = (el) => (el.getAttribute('aria-label') ||
    el.getAttribute('placeholder') || el.innerText || el.getAttribute('title') || '').trim()
    .replace(/\\s+/g, ' ').slice(0, 80)
  let hints = new Set()
  if (document.body) hints.add(name(document.body))
  let dialog = Array.from(document.querySelectorAll('dialog[open], [role="dialog"]'))
    .find(visible)
  let main = document.querySelector('main, [role="main"]')
  let elements = [
    ...Array.from(dialog?.querySelectorAll(control) ?? []).slice(0, 100),
    ...Array.from(main?.querySelectorAll(control) ?? []).slice(0, 100),
    ...Array.from(document.querySelectorAll(control)).slice(0, 100),
    ...Array.from(document.querySelectorAll('h1, nav, main')).slice(0, 20)
  ]
  let hint = ${JSON.stringify(textHint)}
  if (hint) {
    let starts = el => Number(label(el).toLowerCase().startsWith(hint))
    elements = elements.map(el => ({ el, rank: starts(el) }))
      .sort((a, b) => b.rank - a.rank).map(({ el }) => el)
  }
  for (let el of elements) {
    if (!visible(el)) continue
    let target = name(el)
    let parent = el.parentElement?.closest('[id], [class]')
    if (target === el.localName && parent && parent !== document.body) {
      target = name(parent) + ' ' + target
    }
    let text = label(el)
    hints.add(text ? target + ' — ' + JSON.stringify(text) : target)
    if (hints.size >= 16) break
  }
  return [...hints]
})()`

type PageSnapshot = {
  path: string
  finding: string
  lines: string[]
  ids?: string[]
  controls: string[]
  text: string
}

let textHint = (selector: string) =>
  (selector.match(/::?-p-text\(\s*['"]?([^\s)'"]+)/)?.[1] ?? '')
    .toLowerCase()

// A wait can land on a different page, a loading screen, or a visible error.
let pageSummary = (selector: string) =>
  `(() => {
  ${visibleElement}
  ${hiddenElement}
  let brief = (text) => (text ?? '').trim().replace(/\\s+/g, ' ').slice(0, 120)
  let wanted = ${JSON.stringify(selector)}
  let nearby = [...new Set(Array.from(wanted.matchAll(/\\[(data-[a-z0-9_-]+)/gi),
    ([, attr]) => '[' + CSS.escape(attr) + ']'))].slice(0, 4)
  let related = nearby.length ? document.querySelectorAll(nearby.join(',')) : []
  let finding = ''
  let ids = () => [...new Set(Array.from(document.querySelectorAll('[id]'), el => el.id)
    .filter(Boolean))].map(id => '#' + CSS.escape(id))
  let matched = false
  try {
    let matches = document.querySelectorAll(wanted)
    matched = matches.length > 0
    if (!matched) {
      finding = 'No element matched the selector.' + (related.length
        ? ' The page had ' + related.length + ' element(s) with ' + nearby.join(' or ') + '.'
        : nearby.length ? ' The page had no elements with ' + nearby.join(' or ') + '.' : '')
    } else if (!Array.from(matches).some(visible)) {
      finding = 'The selector matched ' + matches.length + ' hidden element(s): ' +
        Array.from(matches).slice(0, 3).map(hiding).join('; ') +
        (matches.length > 3 ? '; …' : '') +
        '. Show one first (the step that opens it), or wait for a visible element.'
    }
  } catch (e) {
    // Puppeteer also accepts selectors beyond CSS, which the page cannot
    // search for; say which kind the wait was for, and how to compare it.
    finding = /::-p-|^(?:text|aria|xpath|pierce)\\/|>>>/.test(wanted)
      ? 'No visible element matched this Puppeteer selector within the wait. ' +
        (/::-p-text\\(/.test(wanted)
          ? 'Compare its text with the visible controls and page text below, '
          : 'Compare it with the visible controls below, ') +
        'or select by one of the page IDs.'
      : 'The selector is not valid CSS: ' + brief(e?.message) + '.'
  }
  let headings = 'h1, h2, [role="heading"]'
  let landmarks = Array.from(document.querySelectorAll(
    'main, nav, aside, body > header, body > footer, dialog[open], ' +
    '[role="main"], [role="navigation"], [role="complementary"], ' +
    '[role="banner"], [role="contentinfo"], [role="region"], [role="dialog"], [role="alertdialog"]'
  )).filter(visible).slice(0, 6).map(el => {
    let named = (el.getAttribute('aria-labelledby') ?? '').split(/\\s+/)
      .filter(Boolean).map(id => document.getElementById(id)).filter(el => el && visible(el))
      .map(el => el.innerText).join(' ')
    let heading = Array.from(el.querySelectorAll(headings)).find(visible)
    let label = brief(named || el.getAttribute('aria-label') || heading?.innerText)
    let role = brief(el.getAttribute('role')) || el.localName
    return label ? role + ' — ' + label : role
  })
  let alerts = Array.from(document.querySelectorAll('[role="alert"], [role="alertdialog"]'))
    .filter(visible).map(el => brief(el.innerText)).filter(Boolean).slice(0, 4)
  let heading = brief(Array.from(document.querySelectorAll(headings)).find(visible)?.innerText)
  let text = (${pageText(600)}).trim()
  let path = location.pathname.replace(/\\/~[^/]+/g, '/~<preview>')
  let lines = [
    'Page title: ' + (brief(document.title) || '(untitled)'),
    heading ? 'Page heading: ' + heading : '',
    landmarks.length ? 'Visible landmarks: ' + landmarks.join('; ') : 'No visible landmarks.',
    alerts.length ? 'Visible alerts: ' + alerts.join('; ') : ''
  ].filter(Boolean)
  let controls = ${pageElements(textHint(selector))}
  return { path, finding, lines, ids: matched ? undefined : ids(), controls, text }
})()`

// A standalone CSS ID selector, including escapes emitted by CSS.escape.
let idSelector =
  /^#(?:[\w\u0080-\uFFFF-]|\\(?:[\da-f]{1,6}[ \t\r\n\f]?|[^\r\n\f]))+$/i

let idHints = (selector: string, ids?: string[]): string[] => {
  if (!ids) return []
  if (!ids.length) return ['The page had no IDs.']
  let length = 120
  let sample = ids.slice(0, 20).map((id) =>
    id.length > length ? id.slice(0, length) + '…' : id
  )
  let closest = selector.length <= length && idSelector.test(selector)
    ? nearest(
      selector.slice(1),
      ids.filter((id) => id.length <= length).map((id) => id.slice(1)),
      1,
      { fallback: true },
    )[0]
    : undefined
  let remaining = ids.length - sample.length
  return [
    ...closest ? [`Closest page ID: #${closest}`] : [],
    `Page IDs: ${sample.join(', ')}${remaining ? ` (${remaining} more)` : ''}`,
  ]
}

let missing = async (
  { page, steps, at, selector, frame, path, since, most, problems, lab }:
    Finding,
  ended: number,
  time: Clock,
  report: (error: unknown) => void,
) => {
  let seconds = Math.min(most, ended - since) / 1000
  let seen: string | undefined
  let why = ''
  try {
    seen = await bounded(
      time,
      lab ? DRAWN_READ : READ,
      () => 'Reading the page after a wait',
      async (signal) => {
        let world = frame?.page ?? await isolated(page, signal)
        signal.throwIfAborted()
        let snapshot = await world.evaluate(pageSummary(selector)) as
          | PageSnapshot
          | undefined
        if (!snapshot?.lines?.length) return ''
        let { path, finding, lines, ids, controls, text } = snapshot
        return [
          `Page path: ${path}`,
          finding,
          ...idHints(selector, ids),
          ...lines,
          ...controls?.length
            ? ['Visible controls and selectors:', ...controls]
            : [],
          text
            ? `Visible page text (excerpt)\n${text}`
            : 'The page had no visible text.',
        ]
          .filter(Boolean).join('\n')
      },
    )
  } catch (e) {
    // A page that navigated during the read is no fault of the browser's.
    if (e instanceof BrowserTimeout) why = `: ${e.message}`
    else if (interruption(e) == 'document') {
      why = ': the page navigated while it was read'
    } else report(e)
  }
  let later = skipped(steps, at)
  return waitExpired(
    `Step ${at} waited ${seconds} s for a visible element matching ${
      JSON.stringify(selector)
    }${frame ? ` in the frame ${JSON.stringify(frame.name)}` : ''}.`,
    `${later ? later + '\n' : ''}${
      seen ||
      `Last requested path: ${path}\nThe rendered page snapshot was unavailable${why}.`
    }\n` +
      (problems.length
        ? `Browser errors before the wait ended\n${problems.join('\n')}\n`
        : '') +
      (seen
        ? `Check steps[${at - 1}] against the page above. `
        : `The page could not be read, so steps[${at - 1}] is unchecked. `) +
      'To inspect a page without actions or a screenshot, send steps: [{wait: 0}], screenshot: false.',
  )
}

type Reading = {
  accessibility?: Checked
  diagnosticsIncomplete?: string
  fit?: Fit
  text: string
  elements?: string[]
  timings?: Timing[]
  scroll?: Scroll
  /** Whether a document that may run no script holds any of its own. */
  scripted?: boolean
}

// Whether the document asks to run script as it loads: a script element, or an
// event handler written as an attribute.
let SCRIPTED = `!!document.querySelector('script') ||
  Array.from(document.querySelectorAll('*')).some((el) =>
    el.getAttributeNames().some((name) => name.startsWith('on')))`

// Whether the whole document is out of sight, as a page is while it holds its
// first paint for its stylesheets and first rows (@yaks/serving/hold). A
// picture of it then is blank, and it has no visible text or controls.
let UNSEEN = `getComputedStyle(document.documentElement).visibility == 'hidden'`

// Wait until the document shows, `most` ms at most: one that stays hidden, or
// that cannot be asked, is seen as it is. What broke the asking breaks the
// reads after it too, which report it. Asked from outside, since a sandboxed
// page runs no timer.
let revealed = async (
  page: Page,
  most: number,
  signal: AbortSignal,
  time: Clock,
) => {
  if (most <= 0) return
  try {
    await bounded(
      time,
      most,
      () => 'Waiting for the page to show',
      async (late) => {
        let stop = AbortSignal.any([signal, late])
        let context: Awaited<ReturnType<typeof isolated>> | undefined
        while (true) {
          try {
            context ??= await isolated(page, stop)
            if (await context.evaluate(UNSEEN) !== true) return
          } catch (e) {
            // The page navigated: ask the document that replaced it.
            if (interruption(e) != 'document') throw e
            context = undefined
          }
          await sleep(REVEAL_POLL, stop, time)
          stop.throwIfAborted()
        }
      },
    )
  } catch {
    signal.throwIfAborted()
  }
}

// A page that draws WebGL on the CPU can hold its thread for most of every
// frame, and axe-core gives the thread back between its rules. The pictures
// are taken by now, so the page's own animation loop gets no more frames.
let STILL = 'void globalThis.yakStill?.()'

// The page diagnostics and the audit have their own deadlines. The short reads
// come first, so an audit that stalls or breaks costs none of them, and a
// stalled read keeps the earlier ones and leaves the audit its whole time.
let checked = async (
  page: Page,
  axe: Axe | null,
  time: Clock,
  report: (error: unknown) => void,
  scroll: boolean,
  preview: boolean,
  drawn: boolean,
  /** The document runs no script, so nothing that waits on a callback in it,
   * as the scroll sample and axe-core do, would ever finish. */
  inert: boolean,
): Promise<Reading> => {
  let read: Reading = { text: '' }
  if (scroll && !inert) {
    try {
      let sample = () =>
        bounded(
          time,
          SCROLL_READ,
          () => 'Sampling scroll',
          async (signal) => {
            let context = await isolated(page, signal)
            return await context.evaluate(SCROLL_SCRIPT) as Scroll | null
          },
        )
      let sampled = await steady(sample, report)
      if (sampled && sampled.distance >= 32) read.scroll = sampled
    } catch (e) {
      report(e)
    }
  }
  let stage = 'opening the diagnostics context'
  // What each read took, so one that runs out of time says whether it stalled
  // or the reads before it had spent the time.
  let since = time.now()
  let spent: string[] = []
  let reading = (name: string) => {
    let now = time.now()
    if (now - since >= 100) {
      spent.push(`${stage} ${((now - since) / 1000).toFixed(1)} s`)
    }
    since = now
    stage = name
  }
  let diagnose = async (
    signal: AbortSignal,
    context: Awaited<ReturnType<typeof isolated>>,
  ) => {
    let ask = async (name: string, expression: string) => {
      signal.throwIfAborted()
      reading(name)
      let value = await context.evaluate(expression)
      signal.throwIfAborted()
      return value
    }
    if (drawn && !inert) {
      reading("stopping the page's animation")
      await evaluate(page, STILL, time, READ)
      signal.throwIfAborted()
    }
    if (axe) {
      read.fit = await ask(
        'measuring the page fit',
        `${FIT}(document, window)`,
      ) as Fit
    }
    read.text = String(
      await ask('reading visible text', pageText(TEXT)),
    )
    if (inert) {
      read.scripted = await ask(
        'looking for scripts',
        SCRIPTED,
      ) as boolean
    }
    if (preview) {
      let elements = await ask(
        'reading visible controls',
        pageElements(),
      )
      if (Array.isArray(elements)) read.elements = elements
    }
    read.timings = await ask(
      'reading page timings',
      timeline(!inert),
    ) as Timing[]
  }
  try {
    await bounded(
      time,
      drawn ? DRAWN_READ : READ,
      () => `The browser's own read while ${stage}`,
      async (signal) => {
        try {
          await diagnose(signal, await isolated(page, signal))
        } catch (e) {
          // The page navigated, which took this world with its document. Read
          // the document that replaced it, once.
          if (signal.aborted || interruption(e) != 'document') throw e
          await diagnose(signal, await isolated(page, signal))
        }
      },
    )
  } catch (e) {
    if (e instanceof BrowserTimeout) {
      read.diagnosticsIncomplete = e.message +
        (spent.length ? ` (before it: ${spent.join(', ')})` : '')
    } else report(e)
  }
  if (axe && inert) {
    read.accessibility = {
      incomplete:
        "The document's sandbox allows no scripts, which axe-core needs",
      retry: false,
    }
  } else if (axe) {
    let stage = 'opening the audit context'
    try {
      read.accessibility = await bounded(
        time,
        CHECK,
        () => `Accessibility check while ${stage}`,
        async (signal) => {
          let context = await isolated(page, signal)
          return await audit(
            {
              evaluate: (expression) => {
                signal.throwIfAborted()
                return context.evaluate(expression)
              },
            },
            axe,
            (name) => stage = name,
          )
        },
      )
    } catch (e) {
      let interrupted = interruption(e)
      read.accessibility = e instanceof BrowserTimeout
        ? { incomplete: e.message }
        : interrupted
        ? { interrupted }
        : { failed: message(e) }
    }
  }
  return read
}

type Loaded =
  & Omit<
    Rendered,
    'duration' | 'accessibility' | 'fit' | 'text' | 'elements' | 'timings'
  >
  & {
    page: Page
    /** Throws {@link Preparing} once a holding page has been seen. */
    prepared: () => void
    traced?: Timing[]
    /** The document runs no script ({@link scriptless}). */
    inert: boolean
  }

class BrowserClosed extends Error {
  constructor(stage: string, cause: unknown) {
    super(`The browser session closed while ${stage}`, { cause })
  }
}

class NavigationTimeout extends Error {}

let closed = (e: unknown) => interruption(e) == 'target'

// A click can return while the destination is still loading. Wait for the
// document the browser started to load before reading or acting on it.
let navigating = (page: Page) => {
  let main:
    | {
      request: PageRequest
      loaded?: boolean
      status?: number
      inert?: boolean
    }
    | undefined
  let pending: PromiseWithResolvers<void> | undefined
  let drawn: ((status: number) => void) | undefined
  let inert = false
  let retry: number | undefined
  let arrived = () => {
    pending?.resolve()
    pending = undefined
  }
  let ready = () => {
    if (!main?.loaded || main.status == null) return
    inert = !!main.inert
    drawn?.(main.status)
  }
  page.on('request', (asked) => {
    if (asked.isNavigationRequest() && asked.frame() === page.mainFrame()) {
      main = { request: asked }
      pending ??= Promise.withResolvers<void>()
    }
  })
  page.on('response', (response) => {
    if (main && response.request?.() === main.request) {
      main.status = response.status()
      let headers = response.headers?.() ?? {}
      main.inert = scriptless(headers['content-security-policy'])
      let after = Number(headers['retry-after'] || NaN)
      if (main.status == 202 && after >= 0) retry = after * 1000
      ready()
    }
  })
  page.on('domcontentloaded', () => {
    if (main) main.loaded = true
    ready()
    arrived()
  })
  page.on('requestfailed', (failed) => {
    if (failed === main?.request) {
      main = undefined
      arrived()
    }
  })
  return {
    pending: () => pending?.promise,
    status: () => main?.status,
    /** How long a document said to wait before asking for it again, in ms,
     * when one has answered that it is not ready. Kept once the holding page
     * reloads into the app: what was seen until then may be of either. */
    retry: () => retry,
    // A move that brought no document leaves the one before it.
    inert: () => main?.inert ?? inert,
    go: async (move: () => Promise<PageResponse | null>) => {
      // Puppeteer's navigation also waits on started child frames. The main
      // document can be drawn as soon as its response and DOM event arrive.
      let document = Promise.withResolvers<number>()
      drawn = document.resolve
      try {
        return await Promise.race([
          document.promise,
          move().then((response) => response?.status() ?? 0),
        ])
      } finally {
        drawn = undefined
      }
    },
  }
}

// The page's first load answered with `html`, and every other request let
// through to the site. Interception holds each request until it is answered,
// so every one is.
let answered = async (
  page: Page,
  html: string,
  error: (e: unknown) => void,
) => {
  let pending = true
  page.on('request', (asked) => {
    let first = pending && asked.isNavigationRequest() &&
      asked.frame() === page.mainFrame()
    if (first) pending = false
    let went = first
      ? asked.respond({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: html,
      })
      : asked.continue()
    went.catch(error)
  })
  await page.setRequestInterception(true)
}

let loaded = async (
  browser: Browser,
  {
    url,
    view,
    cookies = [],
    steps = [],
    allow = [],
    audit,
    html,
    screenshot,
    repeatable,
  }: Visit,
  /** Whether the session is a lab one, and whether to watch for a page refused
   * WebGL, which ends this visit for one in a lab session. */
  { lab, probe }: { lab: boolean; probe: boolean },
  ms: number,
  time: Clock,
  report: (error: unknown) => void,
  /** Hears each wait the visit asked for, in ms, as it ends. */
  waited: (ms: number) => void,
  screens?: Screens,
  files?: MockupAssets,
  traceRead?: TraceRead,
  codes?: Codes,
): Promise<Loaded> => {
  let stage = 'opening the page'
  let waitingFor = (next: string) => {
    stage = next
    screens?.progress(next)
  }
  waitingFor(stage)
  let finding: Finding | undefined
  let openingDocument = false
  // A draft whose holding page came at any point ends the visit: its steps
  // write to the draft's own branch, so they can be taken again.
  let navigation: ReturnType<typeof navigating> | undefined
  let unready = () =>
    repeatable && audit !== false ? navigation?.retry() : undefined
  let prepared = () => {
    let after = unready()
    if (after != null) throw new Preparing(after)
  }
  let load = loadTime(lab, repeatable)
  let deadline = time.now() + ms
  // A visit taken again starts its reply over, so no frame of this one's
  // recording may follow it.
  let over = false
  let loading = bounded(
    time,
    ms,
    () => `Browser visit while ${stage}`,
    async (signal) => {
      let page = await browser.newPage()
      let console: Rendered['console'] = []
      let dialogs: Rendered['dialogs'] = []
      let errors: string[] = []
      let problems: string[] = []
      let problem = (text: string) => {
        text = text.slice(0, 500)
        if (problems.includes(text)) return
        if (problems.length == 5) problems.shift()
        problems.push(text)
      }
      let networkError = (text: string) => {
        text = text.slice(0, 500)
        if (errors.length < 100 && !errors.includes(text)) errors.push(text)
        problem(text)
      }
      // A failure keeps its stack wherever it is listed: in `errors` for the
      // caller, and in `problems` when a wait ends on it.
      let error = (e: unknown) => {
        let text = message(e)
        if (errors.length < 100) errors.push(text)
        problem(text)
      }
      let origin = new URL(url).origin
      let data = new Set<PageRequest>()
      if (audit !== false) {
        page.on('request', (request) => {
          let type = request.resourceType?.()
          if (
            (type == 'fetch' || type == 'xhr') &&
            request.frame() === page.mainFrame() &&
            sameOriginPath(origin, request.url())
          ) data.add(request)
        })
        page.on('requestfinished', (request) => data.delete(request))
      }
      page.on('response', (response) => {
        if (response.status() < 400) return
        let path = sameOriginPath(origin, response.url())
        if (path) networkError(`HTTP ${response.status()} for ${path}`)
      })
      page.on('requestfailed', (request) => {
        data.delete(request)
        let failure = request.failure?.()?.errorText
        if (!failure || failure == 'net::ERR_ABORTED') return
        let path = sameOriginPath(origin, request.url())
        if (path) networkError(`${failure} for ${path}`)
      })
      let refused = false
      page.on('console', (m) => {
        if (probe && m.text() == NO_WEBGL) refused = true
        else if (console.length < 100 && !edge(m)) {
          console.push({ type: m.type(), text: m.text().slice(0, 2000) })
        }
      })
      page.on('dialog', (d) => {
        if (dialogs.length < 100) {
          dialogs.push({ type: d.type(), message: d.message().slice(0, 2000) })
        }
        d.dismiss().catch(error)
      })
      page.on('pageerror', error)
      page.on('error', error)
      let settle = view.settle ? settling(page, time, data) : undefined
      signal.throwIfAborted()
      if (probe) await page.evaluateOnNewDocument(WEBGL_PROBE)
      if (lab && audit !== false) await page.evaluateOnNewDocument(STOPPABLE)
      await page.setViewport(viewport(view))
      signal.throwIfAborted()
      await throttled(page, view, url)
      signal.throwIfAborted()
      if (view.dark !== undefined) {
        await page.emulateMediaFeatures([
          { name: 'prefers-color-scheme', value: view.dark ? 'dark' : 'light' },
        ])
      }
      signal.throwIfAborted()
      if (!files && cookies.length) await page.setCookie(...cookies)
      signal.throwIfAborted()
      if (allow.length) {
        await page.browserContext().overridePermissions(
          new URL(url).origin,
          allow,
        )
      }
      signal.throwIfAborted()
      if (files) await serveMockup(page, files, error)
      else if (html != null) await answered(page, html, error)
      signal.throwIfAborted()
      let moves = navigation = navigating(page)
      waitingFor('waiting for the page to reach DOMContentLoaded')
      let status = 0
      let partial = false
      let path = sameOriginPath(origin, url) ?? '/'
      openingDocument = true
      try {
        status = await moves.go(() =>
          page.goto(url, {
            waitUntil: 'domcontentloaded',
            timeout: load,
          })
        )
      } catch (e) {
        if (closed(e)) throw e
        if (
          e instanceof Error &&
          e.message ===
            `Navigation timeout of ${load} ms exceeded`
        ) {
          let response = moves.status()
          if (audit === false || response == null) {
            throw new NavigationTimeout(
              `The main document did not reach DOMContentLoaded within ${
                load / 1000
              } seconds.`,
              { cause: e },
            )
          }
          status = response
          partial = true
        } else error(e)
      }
      openingDocument = false
      signal.throwIfAborted()
      prepared()
      let ready = async () => {
        for (
          let loading = moves.pending();
          loading;
          loading = moves.pending()
        ) {
          waitingFor('waiting for DOMContentLoaded after navigation')
          await loading
          signal.throwIfAborted()
        }
        signal.throwIfAborted()
        prepared()
      }
      if (view.wait && !partial) {
        waitingFor(
          settle
            ? `waiting up to ${view.wait} ms for the page to settle`
            : `waiting ${view.wait} ms after the page loaded`,
        )
        waited(
          await pause(
            view.wait,
            'The post-load wait',
            deadline - time.now(),
            signal,
            time,
            undefined,
            settle,
          ),
        )
      }
      let shots: Rendered['shots'] = []
      let evaluated: string[] = []
      let photograph = () =>
        page.screenshot({
          type: 'png',
          encoding: 'base64',
          optimizeForSpeed: audit === false,
        })
      // Without a picture, only the wait for the page to show, which what is
      // read of it afterwards needs too.
      let shoot = async (stage: string, picture = true) => {
        let take = async () => {
          if (!partial) await ready()
          signal.throwIfAborted()
          // A browse visit names its own waits, and may want the page as it
          // loads.
          if (audit !== false) {
            waitingFor('waiting for the page to show')
            await revealed(
              page,
              Math.min(REVEAL, deadline - time.now() - READ),
              signal,
              time,
            )
            signal.throwIfAborted()
          }
          waitingFor(stage)
          return picture ? await photograph() : ''
        }
        try {
          return await take()
        } catch (e) {
          if (interruption(e) != 'document') throw e
          return await take()
        }
      }
      let traced = view.trace
        ? await tracing(await page.createCDPSession(), time, traceRead)
        : undefined
      let filming = view.record
        ? await recording(
          await page.createCDPSession(),
          view,
          async (frame) => {
            if (over) return
            if (screens) await screens.shot(frame.name, frame.image)
            else shots.push(frame)
          },
        )
        : undefined
      let canAct = !partial &&
        (audit === false || status > 0 && status < 400)
      if (!canAct && steps.length) {
        errors.push(
          partial
            ? 'The document was still loading. Browser steps did not run.'
            : status
            ? `The page answered HTTP ${status}. Browser steps did not run.`
            : 'The browser could not load the page. Browser steps did not run.',
        )
      }
      // A second visit takes the steps again, so it is taken only while
      // none has acted on anything live.
      let acted = false
      let redraw = () => {
        if (refused && (repeatable || !acted)) throw new NoWebGL()
      }
      for (let [i, step] of (canAct ? steps : []).entries()) {
        signal.throwIfAborted()
        redraw()
        acted ||= !watches(step)
        if (!('wait' in step)) await ready()
        let at = `Step ${i + 1}`
        waitingFor(`taking step ${i + 1}`)
        if ('wait' in step) {
          waitingFor(`${stage} (waiting ${step.wait} ms)`)
          waited(
            await pause(
              step.wait,
              at,
              deadline - time.now(),
              signal,
              time,
              () => skipped(steps, i + 1),
            ),
          )
          continue
        }
        if ('open' in step) {
          waitingFor(`opening ${step.open}`)
          let address = new URL(step.open, url).href
          try {
            status = await moves.go(() =>
              page.goto(address, {
                waitUntil: 'domcontentloaded',
                timeout: load,
              })
            )
          } catch (e) {
            if (closed(e)) throw e
            // A page that will not load, such as one opened off the network
            // with nothing cached, is the page's answer: the visit says so on
            // its errors and ends with what the browser shows, as a failed
            // step does.
            status = 0
            error(new Error(`step ${i + 1} ${said(step)}: ${message(e)}`))
            break
          }
          path = sameOriginPath(origin, address) ?? path
          continue
        }
        if ('push' in step) {
          waitingFor('pushing a message')
          await push(page, new URL(url).origin, step.push)
          continue
        }
        if ('offline' in step) {
          await network(page, view, step.offline)
          continue
        }
        if ('eval' in step) {
          waitingFor(`taking step ${i + 1} (evaluating)`)
          try {
            evaluated.push(await evaluate(page, step.eval, time, STEP))
          } catch (e) {
            if (interruption(e) != 'document') throw e
            evaluated.push(`error: ${(e as Error).message}`)
          }
          continue
        }
        if ('shot' in step) {
          let image = await shoot(`${stage} (taking a screenshot)`)
          signal.throwIfAborted()
          waitingFor(`sending the screenshot for step ${i + 1}`)
          if (screens) await screens.shot(step.shot, image)
          else shots.push({ name: step.shot, image })
          continue
        }
        if ('code' in step) {
          if (!codes) {
            throw new CallError(
              'arguments',
              `steps[${i}]: a code step needs a visit its caller can send a code to, as admin_browse makes.`,
            )
          }
          let most = step.within ?? UNTIL
          waitingFor(`taking step ${i + 1} (waiting for the sign-in code)`)
          let since = time.now()
          let code = await codeSent(codes, most, signal, time)
          waited(time.now() - since)
          if (!code) {
            errors.push(
              `Step ${i + 1} waited ${
                Math.round(most / 1000)
              } s for the sign-in code to ${step.code}, and none was sent.\n` +
                skipped(steps, i + 1),
            )
            break
          }
          step = {
            type: code,
            ...step.into ? { into: step.into } : {},
            ...step.in ? { in: step.in } : {},
          }
        }
        try {
          await taken(
            page,
            view,
            step,
            async (css, action, name, most = FIND) => {
              waitingFor(`taking step ${i + 1} (waiting for a visible element)`)
              let since = time.now()
              let look = async (
                css: string,
                frame?: Finding['frame'],
              ) => {
                css = selector(css)
                finding = {
                  page,
                  steps,
                  at: i + 1,
                  selector: css,
                  frame,
                  path,
                  since,
                  most,
                  problems,
                  lab,
                }
                let left = most - (time.now() - since)
                let el = await shown(
                  frame?.page ?? page,
                  css,
                  left,
                  signal,
                  time,
                )
                if (!el) throw new ElementWaitExpired()
                return el
              }
              let frame: Finding['frame']
              if (name) {
                let inside = await (await look(name)).contentFrame()
                if (!inside) {
                  throw new CallError(
                    'arguments',
                    `steps[${i}].in: ${JSON.stringify(name)} is not a frame.`,
                  )
                }
                frame = { name, page: inside }
              }
              let el = await look(css, frame)
              finding = undefined
              waitingFor(`taking step ${i + 1} (${action} the element)`)
              return el
            },
            signal,
            moves.go,
          )
        } catch (e) {
          // What a step waits for may be what a refused WebGL never drew.
          if (e instanceof ElementWaitExpired) redraw()
          // What it watched for never came. The caller waited to see the page
          // by now, so the visit ends with its picture rather than a refusal.
          if (
            e instanceof ElementWaitExpired && 'until' in step && finding
          ) {
            let late = await missing(finding, time.now(), time, report)
            finding = undefined
            errors.push(late.message)
            break
          }
          if (
            e instanceof CallError || e instanceof ElementWaitExpired ||
            closed(e)
          ) throw e
          if (!signal.aborted) finding = undefined
          error(new Error(`step ${i + 1} ${said(step)}: ${message(e)}`))
          break
        }
      }
      signal.throwIfAborted()
      if (!partial && audit !== false && moves.pending()) {
        // Leave time to capture the current document if a redirect stalls.
        try {
          await bounded(
            time,
            deadline - time.now() - READ,
            () => 'Waiting for the current document',
            ready,
          )
        } catch (e) {
          if (!(e instanceof BrowserTimeout)) throw e
          partial = true
        }
      }
      if (!partial) await ready()
      redraw()
      if (refused) {
        errors.push(
          "The page asked for WebGL after a step, so it is not drawn here: the released app's steps are not taken twice. Preview a draft to see it.",
        )
      }
      waitingFor('reading the trace')
      let trace = await traced?.()
      signal.throwIfAborted()
      waitingFor('stopping the recording')
      let film = await filming?.()
      signal.throwIfAborted()
      let image = screenshot === false && audit === false
        ? ''
        : await shoot('taking the final screenshot', screenshot !== false)
      signal.throwIfAborted()
      if (screens && image) {
        waitingFor('sending the final screenshot')
        await screens.shot('end', image)
      }
      return {
        page,
        prepared,
        inert: moves.inert(),
        image: screens ? '' : image,
        shots,
        console,
        dialogs,
        errors,
        status,
        ...partial
          ? { loading: 'document' as const }
          : data.size
          ? { loading: 'data' as const }
          : {},
        ...evaluated.length ? { evaluated } : {},
        ...film != null ? { recorded: film } : {},
        ...trace
          ? {
            traced: [
              {
                name: 'trace',
                url,
                ms: 0,
                parts: {
                  events: trace.events,
                  marked: String(trace.marked),
                  tasks: trace.tasks.length,
                },
                server: {},
              },
              ...trace.tasks.map((t) => ({
                name: 'task',
                url,
                ms: t.ms,
                parts: {
                  at: t.at,
                  ...Object.fromEntries(t.spent),
                  styled: t.styled,
                  laid: t.laid,
                  ...Object.fromEntries(
                    t.why.map(([w, n]) => [`why ${w}`, n]),
                  ),
                  ...Object.fromEntries(
                    t.hot.map(([f, ms]) => [`fn ${f}`, ms]),
                  ),
                  ...t.under.length ? { under: t.under.join(' > ') } : {},
                },
                server: {},
              })),
            ],
          }
          : {},
      }
    },
  )
  try {
    return await loading
  } catch (e) {
    // The holding page is why the step or read failed.
    prepared()
    if (
      finding &&
      (e instanceof BrowserTimeout || e instanceof ElementWaitExpired)
    ) {
      let ended = Math.min(deadline, time.now())
      waited(Math.min(finding.most, ended - finding.since))
      throw await missing(finding, ended, time, report)
    }
    if (openingDocument && e instanceof BrowserTimeout) {
      throw new NavigationTimeout(
        'The main document did not reach DOMContentLoaded before the browser visit deadline.',
        { cause: e },
      )
    }
    throw closed(e) ? new BrowserClosed(stage, e) : e
  } finally {
    over = true
  }
}

export let capture = async (
  browsing: Browsing,
  visit: Visit,
  /** Charged the browser time the visit held, and told a preview's
   * {@link BrowserTiming}, whether it rendered or failed. */
  used: (duration: number, timing?: BrowserTiming) => Promise<void> = () =>
    Promise.resolve(),
  time: Clock = system,
  {
    hold = () => {},
    report = () => {},
    screens,
    files,
    traceRead,
    codes,
  }: Partial<SessionOptions> & {
    screens?: Screens
    files?: MockupAssets
    traceRead?: TraceRead
    codes?: Codes
  } = {},
): Promise<Rendered> => {
  let start = time.now()
  let preview = visit.audit !== false
  let browserTiming = { opening: 0, page: 0, diagnostics: 0, waited: 0 }
  let opened = false
  // One visit in a session of the kind `lab` names, tried again in a fresh
  // one when the first was the browser's failure.
  let visited = async (lab: boolean, probe: boolean) => {
    let opening = time.now() + OPEN
    let render = visitTime(visit, lab)
    let end = opening + render
    let left = () => end - time.now()
    // Planned waits send no DevTools commands. Keep the browser alive for the
    // full visit budget; withSession still closes it as soon as we finish.
    let keepAlive = Math.max(
      30_000,
      OPEN + Math.ceil(render) + (preview ? CHECK : 0) +
        (lab ? DRAWN_READ : READ) + RELEASE,
    )
    let sessions: Sessions<Browser> = {
      ...browsing,
      acquire: (signal) => browsing.acquire(signal, keepAlive, lab),
    }
    let attempt = (openBy: number) => {
      opened = false
      let began = time.now()
      return withSession(sessions, openBy, time, {
        hold,
        report,
        progress: screens?.progress,
      }, async (browser) => {
        opened = true
        browserTiming.opening += time.now() - began
        let pageAt = time.now()
        await screens?.reset()
        let { page, prepared, inert, traced = [], ...shot } = await loaded(
          browser,
          visit,
          { lab, probe },
          Math.min(render, left()),
          time,
          report,
          (ms) => browserTiming.waited += ms,
          screens,
          files,
          traceRead,
          codes,
        ).finally(() => browserTiming.page += time.now() - pageAt)
        let readingAt = time.now()
        screens?.progress("reading the page's text and timings")
        let { scripted, ...read } = await checked(
          page,
          visit.audit === false ? null : browsing.axe,
          time,
          // A scroll sample past its deadline or a page that navigated
          // during a read is not a fault of ours. Only a read that broke is.
          (e) => {
            let gone = interruption(e)
            if (
              !(e instanceof BrowserTimeout || gone == 'document' ||
                preview && gone)
            ) report(e)
            if (shot.errors.length < 100) shot.errors.push(message(e))
          },
          !!visit.scroll && !shot.loading && shot.status >= 200 &&
            shot.status < 300,
          preview,
          preview && lab,
          inert,
        )
        browserTiming.diagnostics += time.now() - readingAt
        prepared()
        return {
          ...shot,
          // Chrome says the same of the browser's own scripts and the page's.
          // A document that holds none had only the browser's blocked.
          ...inert && scripted === false
            ? { console: shot.console.filter((m) => !BLOCKED.test(m.text)) }
            : {},
          ...read,
          ...traced.length
            ? { timings: [...read.timings ?? [], ...traced] }
            : {},
        }
      }).finally(() => {
        if (!opened) browserTiming.opening += time.now() - began
      })
    }
    let retryable = (e: unknown) => {
      if (e instanceof BrowserClosed) {
        return visit.steps?.every(watches) ?? true
      }
      // A session that never opened ran none of the visit, so any visit may
      // try a fresh one: Cloudflare's browser is sometimes slow to allocate.
      if (!opened && e instanceof BrowserTimeout) return true
      return preview && e instanceof NavigationTimeout
    }
    try {
      return await attempt(opening)
    } catch (e) {
      if (left() <= CONNECT || !retryable(e)) throw e
      if (e instanceof BrowserClosed) report(e)
      return await attempt(Math.min(end, time.now() + OPEN))
    }
  }
  // The visit again from its start, in a fresh session with its whole time, for
  // as long as the draft is being built. The holding page is never the answer.
  let unready: number | undefined
  let prepared: typeof visited = async (lab, probe) => {
    while (true) {
      try {
        return await visited(lab, probe)
      } catch (e) {
        if (!(e instanceof Preparing)) throw e
        unready ??= time.now()
        if (time.now() + e.after - unready > PREPARING) {
          throw waitExpired(
            'The draft was still being built when this preview gave up, so there is no screenshot or page check.',
            'Preview it again in a minute, once nothing is changing its files.',
          )
        }
        await sleep(e.after, undefined, time)
      }
    }
  }
  // The visit again for a page refused WebGL, in a lab session. That browser
  // is experimental: one that won't open leaves the page seen without it.
  let drawn = async (): Promise<Omit<Rendered, 'duration'>> => {
    try {
      return { ...await prepared(true, false), softwareGL: true }
    } catch (e) {
      if (opened) throw e
      report(e)
      let seen = await prepared(false, false)
      seen.errors.push(
        "Cloudflare's browser that draws WebGL did not open, so the page's 3D is not drawn here. Preview again later.",
      )
      return seen
    }
  }
  let result: Omit<Rendered, 'duration'>
  let duration: number
  try {
    try {
      result = await prepared(!preview, preview)
    } catch (e) {
      if (!(e instanceof NoWebGL)) throw e
      result = await drawn()
    }
  } catch (e) {
    if (e instanceof NavigationTimeout) {
      throw waitExpired(`${e.message} Retry the browser visit.`)
    }
    if (preview && !opened && e instanceof BrowserTimeout) {
      throw new CallError('browser_timeout', `${e.message}. Retry the preview.`)
    }
    throw e
  } finally {
    duration = Math.max(0, time.now() - start)
    await used(duration, preview ? browserTiming : undefined)
  }
  return { ...result, duration, ...preview ? { browserTiming } : {} }
}

let documentTooLarge = () =>
  new CallError(
    'html_too_large',
    `a page's document runs to ${
      HTML_LIMIT / 1_000_000
    } million characters at most`,
  )

let visitIn = async (
  req: Request,
): Promise<{ visit: Visit; files?: MockupAssets }> => {
  if (req.headers.get('content-type') != WIRE) {
    return { visit: await req.json() }
  }
  let file = await readAsk<BrowseVisit>(req.body)
  try {
    let { mockup, ...visit } = file.head
    if (mockup != null) {
      let files = await mockupAssets(mockup, file.size ?? 0, file.body)
      let path = mockupPath(visit.url)
      if (!path || !files.has(path)) {
        throw new CallError(
          'mockup_page',
          'Choose a page in the mockup directory.',
        )
      }
      return { visit, files }
    }
    if ((file.size ?? 0) > HTML_BYTES) throw documentTooLarge()
    if (!file.body) return { visit }
    // Puppeteer's intercepted response requires the document as one string.
    let held = await holding({ stream: file.body }, HTML_BYTES)
    if (!(held instanceof Uint8Array)) {
      await held.stream.cancel()
      throw documentTooLarge()
    }
    let html = new TextDecoder('utf-8', { ignoreBOM: true }).decode(held)
    if (html.length > HTML_LIMIT) throw documentTooLarge()
    return { visit: { ...visit, html } }
  } finally {
    await file.close()
  }
}

let run = async (
  req: Request,
  browsing: Browsing,
  time: Clock,
  hold?: Hold,
  screens?: Screens,
  traceRead?: TraceRead,
  codes?: Codes,
): Promise<Reply> => {
  let duration = 0
  let timing: BrowserTiming | undefined
  let faults: Fault[] = []
  let report = (e: unknown) => faults.push(failure(e))
  let result: Rendered | Failed
  try {
    let { visit, files } = await visitIn(req)
    result = await capture(
      browsing,
      visit,
      (ms, held) => {
        duration = ms
        timing = held
        return Promise.resolve()
      },
      time,
      { hold, report, screens, files, traceRead, codes },
    )
  } catch (e) {
    result = e instanceof CallError
      ? {
        failed: e.message,
        refusal: e.code,
        ...e.detail ? { refusalSummary: e.summary } : {},
        duration,
        ...timing ? { browserTiming: timing } : {},
      }
      : { ...failure(e), duration, ...timing ? { browserTiming: timing } : {} }
  }
  return { ...result, ...faults.length ? { faults } : {} }
}

/** The browser service's reply carries elapsed time on both paths. */
export let answer = (
  browsing: Browsing,
  time: Clock = system,
  hold?: Hold,
  /** Reads the sign-in code a visit's caller sent it, by the visit's id. */
  codes?: (id: string) => Promise<string | null>,
): (req: Request) => Promise<Response> =>
async (req: Request): Promise<Response> => {
  if (req.headers.get('accept') == WIRE) {
    let id = browserRequestId(req.headers.get(BROWSE_ID))
    if (id) {
      console.log({
        message: 'Browse service received the visit',
        browse_id: id,
      })
    }
    return streamBrowse(
      req.headers.get(PROGRESS) == '1',
      time,
      async (screens) => {
        let said = await run(
          req,
          browsing,
          time,
          hold,
          screens,
          id
            ? (phase, data) => {
              console.log({
                message: 'Browse trace read',
                browse_id: id,
                phase,
                ...data,
              })
            }
            : undefined,
          id && codes ? () => codes(id) : undefined,
        )
        if (id) {
          console.log({
            message: 'Browse service prepared the result',
            browse_id: id,
            browser_ms: said.duration,
            failed: 'failed' in said,
          })
        }
        if ('failed' in said) return said
        let { image: _image, shots: _shots, ...result } = said
        return result
      },
    )
  }
  let result = await run(req, browsing, time, hold)
  let status = !('failed' in result)
    ? 200
    : result.refusal == 'html_too_large'
    ? 413
    : result.refusal
    ? 400
    : result.timeout
    ? 504
    : 500
  return Response.json(result, { status })
}
