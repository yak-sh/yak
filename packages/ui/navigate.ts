/**
 * Moving between a site's server-drawn pages without loading a new document.
 * A link to a page of the same origin is fetched, and the page it answers is
 * laid over the one on screen (`morph`): a node that stands in both pages
 * keeps its place, its listeners and its loaded image, and only what differs
 * is changed. The sidebar and the header of a shell stay as they were, and an
 * image beside a link never loads again.
 *
 * A page takes part by loading the navigator in a script marked
 * `data-navigate` (`TAKES`, `start`); a link to a page that does not load it
 * or that another deploy drew (`DEPLOY`), a failed fetch or an answer that is
 * not HTML is followed as the browser would follow it, and so is one whose
 * swap fails.
 *
 * What scripts do across a swap:
 *
 * - A script with a `src` runs once in the document's life, the first time a
 *   page names it. One that binds elements as it loads binds what each swap
 *   brings on `yak-page` too, once an element (`arrived`), and once
 *   across the copies of it pages from different releases name (`hold`).
 * - A script written into the page is the page's own: it runs after every
 *   swap that lands on its page. Before each swap the document hears
 *   `yak-leave`, and such a script takes back there what it set going (a
 *   listener on the window, a timer), most simply by adding its listeners
 *   with a signal it aborts then (`leaving`).
 * - A script marked `data-stays` holds its page (a socket, a mounted app)
 *   and cannot be taken back: a page holding one is left by loading the next,
 *   the next page's frame drawn at once where it holds one (`FRAME`). It
 *   still draws in place what it draws itself (`DRAW`), since it is not left.
 *
 * A region a script draws for the whole tab rather than for one page (an
 * overlay over every page) is marked `data-kept` (`KEPT`): where the next page
 * has it too, by its id, a swap leaves it as it stands, open, typed in and
 * drawn, and its script goes on drawing it. Where a script sets only some
 * attributes of a region's children (a list's rows its fit hides), the
 * region names them (`OWNS`), and a swap leaves them be.
 *
 * @module
 */

import { slideIn } from './slide.ts'
import { ARRIVE, depart, LEAVING } from './motion.ts'
import { type Clock, hedge, parseUrl, system } from '@yaks/fp'
import { rayOf } from '@yaks/trace/browser'
import type { HistoryPort } from './history.ts'
import { type Result, result } from './interaction.ts'
import { AHEAD, lookingAhead, WARM, warmer } from './ahead.ts'

export { AHEAD, lookingAhead, WARM }

/** What a swap did to the nodes on screen: those kept in place, those made
 * from the new page, those taken away. */
export type Tally = { kept: number; made: number; dropped: number }

/** The mark on the script that loads the navigator: a page wearing it
 * takes part. */
export let TAKES = 'data-navigate'
/** The mark on a region a script draws across pages, which a swap leaves
 * as it is where the next page has it too. */
export let KEPT = 'data-kept'
/** Heard on the document before a swap, by the page it takes away. */
export let LEAVE = 'yak-leave'
/** Heard on the document after a swap, by the page it brought. */
export let PAGE = 'yak-page'

let ELEMENT = 1
let TEXT = 3
let COMMENT = 8

let el = (n: Node): Element | null =>
  n.nodeType == ELEMENT ? n as Element : null

// What makes a node the same node in both pages, where something does: its
// id, its `data-key`, the address an image, script, video, sound, frame, link
// or anchor names. A video kept by its address goes on playing where the
// nodes before it changed.
let SOURCED = new Set(['img', 'script', 'video', 'audio', 'iframe'])
let keyOf = (n: Node): string | null => {
  let e = el(n)
  if (!e) return null
  let tag = e.localName
  if (e.id) return `${tag}#${e.id}`
  let key = e.getAttribute('data-key')
  if (key != null) return `${tag}[${key}]`
  let at = SOURCED.has(tag)
    ? e.getAttribute('src')
    : tag == 'a' || tag == 'link'
    ? e.getAttribute('href')
    : null
  return at ? `${tag} ${e.getAttribute('rel') ?? ''} ${at}` : null
}

let alike = (a: Node, b: Node) =>
  a.nodeType == b.nodeType &&
  (a.nodeType != ELEMENT ||
    (a as Element).localName == (b as Element).localName)

let size = (n: Node): number => {
  let count = 1
  for (let c of n.childNodes) count += size(c)
  return count
}

// A form control whose value the page sends: set as the property too, since
// the attribute alone no longer moves what a control shows once it is drawn.
let control = (a: Element, b: Element) => {
  let input = a as HTMLInputElement
  if (a.localName == 'input') {
    let value = b.getAttribute('value')
    if (value != a.getAttribute('value')) input.value = value ?? ''
    let checked = b.hasAttribute('checked')
    if (checked != a.hasAttribute('checked')) input.checked = checked
  }
  if (a.localName == 'option') {
    let selected = b.hasAttribute('selected')
    if (selected != a.hasAttribute('selected')) {
      ;(a as HTMLOptionElement).selected = selected
    }
  }
  if (a.localName == 'textarea' && a.textContent != b.textContent) {
    ;(a as HTMLTextAreaElement).value = b.textContent ?? ''
  }
}

/** The mark on an element whose children wear attributes a script sets, by
 * name, space-separated: a list's rows its fit hides (`data-owns="hidden"`,
 * @yaks/ux/fit-list). A morph leaves those attributes as they stand on each
 * child it keeps, whatever the next page says of them, so the script finds
 * its work as it left it and does it again only where the children changed.
 * Written over by every swap, the side's 59 hidden apps were shown and
 * hidden again three times a press, each a layout of the whole page. */
export let OWNS = 'data-owns'

let attributes = (a: Element, b: Element, o: Morphing) => {
  control(a, b)
  let owns = a.parentElement?.getAttribute(OWNS)?.split(' ')
  // Where a script placed a popover (./placement.ts) stays: a redraw while a
  // menu is open would otherwise send it to the window's corner.
  let mine = (name: string) =>
    !!owns?.includes(name) ||
    name == 'style' && a.hasAttribute('popover') && !b.hasAttribute('style')
  for (let { name } of [...a.attributes]) {
    if (!b.hasAttribute(name) && !o.keeps?.(a, name) && !mine(name)) {
      a.removeAttribute(name)
    }
  }
  for (let { name, value } of [...b.attributes]) {
    if (a.getAttribute(name) != value && !mine(name)) {
      a.setAttribute(name, value)
    }
  }
}

/** Options for `morph`: `leave` names a node of the old page that stays where
 * the new page has nothing for it (a stylesheet a script put in the head), and
 * `keeps` an attribute of one that stays where the new page has no word on it
 * (a fold the person opened, redrawn from rows). */
export type Morphing = {
  leave?: (n: Node) => boolean
  keeps?: (e: Element, name: string) => boolean
}

/** Make `was` the same as `next` in place, keeping every node of `was` that
 * stands in `next` (by `keyOf`, else by its kind at its place), and answer
 * what was kept, made and dropped. Nodes are made in `was`'s document. A
 * row dropped from a list that changes as a person watches (`data-arrive`)
 * plays its way out first, and goes once it has (./motion.ts `depart`). */
/// import { parseHTML } from 'linkedom'
/// let { document } = parseHTML('<ul><li id="a">A</li><li>B</li></ul>')
/// let next = parseHTML('<ul><li id="a">A</li><li>C</li></ul>').document
/// let a = document.getElementById('a')
/// morph(document.querySelector('ul'), next.querySelector('ul'))
/// document.querySelector('ul').outerHTML -> '<ul><li id="a">A</li><li>C</li></ul>'
/// document.getElementById('a') == a -> true
export let morph = (
  was: Node,
  next: Node,
  o: Morphing = {},
  tally: Tally = { kept: 0, made: 0, dropped: 0 },
): Tally => {
  if (was.nodeType == TEXT || was.nodeType == COMMENT) {
    if (was.nodeValue != next.nodeValue) was.nodeValue = next.nodeValue
    tally.kept++
    return tally
  }
  let a = el(was), b = el(next)
  if (a && b) {
    if (a.isEqualNode(b)) {
      tally.kept += size(a)
      return tally
    }
    attributes(a, b, o)
    if (a.localName == 'script') {
      if (!b.hasAttribute('src')) a.textContent = b.textContent
      tally.kept++
      return tally
    }
    if (a.localName == 'template') {
      if (a.innerHTML != b.innerHTML) a.innerHTML = b.innerHTML
      tally.kept++
      return tally
    }
  }
  tally.kept++
  children(was, next, o, tally)
  return tally
}

let children = (was: Node, next: Node, o: Morphing, tally: Tally) => {
  let doc = was.ownerDocument ?? was as Document
  let old = [...was.childNodes]
  let keyed = new Map<string, Node>()
  for (let n of old) {
    let key = keyOf(n)
    if (key && !keyed.has(key)) keyed.set(key, n)
  }
  let used = new Set<Node>()
  let at = 0
  let pairs: [Node, Node][] = []
  let wanted = [...next.childNodes].map((n) => {
    let key = keyOf(n)
    let match: Node | undefined
    if (key) {
      match = keyed.get(key)
      if (match && (used.has(match) || !alike(match, n))) match = undefined
    } else {
      while (at < old.length && (used.has(old[at]) || keyOf(old[at]))) at++
      if (at < old.length && alike(old[at], n)) match = old[at++]
    }
    if (!match) {
      let made = doc.importNode(n, true)
      tally.made += size(made)
      return made
    }
    used.add(match)
    pairs.push([match, n])
    return match
  })
  let ref = was.firstChild
  for (let n of wanted) {
    while (ref && !used.has(ref)) ref = ref.nextSibling
    if (n == ref) ref = ref.nextSibling
    else was.insertBefore(n, ref)
  }
  for (let n of old) {
    if (used.has(n) || o.leave?.(n)) continue
    tally.dropped += size(n)
    let row = el(n)
    if (row && was == row.parentNode && el(was)?.hasAttribute(ARRIVE)) {
      if (!row.hasAttribute(LEAVING)) depart(row, () => row.remove())
    } else n.parentNode?.removeChild(n)
  }
  for (let [a, b] of pairs) {
    if (kept(a, b)) tally.kept += size(a)
    else morph(a, b, o, tally)
  }
}

// A region both pages mark as a script's own: left as it stands.
let kept = (a: Node, b: Node) =>
  !!el(a)?.hasAttribute(KEPT) && !!el(b)?.hasAttribute(KEPT)

// What a head keeps of the page before: what a script or the browser put
// there and a later page has no word on.
let leaveInHead = (n: Node) => {
  let e = el(n)
  if (!e) return false
  let rel = e.getAttribute('rel') ?? ''
  return (e.localName == 'script' && e.hasAttribute('src')) ||
    e.localName == 'style' ||
    (e.localName == 'link' && /stylesheet|preload|modulepreload/.test(rel))
}

let RUNS = /^(|module|text\/javascript|application\/javascript)$/

/** The scripts of a document that run, as nodes. */
let scripts = (doc: Document): HTMLScriptElement[] =>
  [...doc.querySelectorAll('script')].filter((s) =>
    RUNS.test(s.getAttribute('type') ?? '')
  )

/** Where a script's `src` leads, whole, or null for one written in. */
let source = (s: Element, base: string): string | null => {
  let src = s.getAttribute('src')
  return src ? new URL(src, base).href : null
}

/** A script that runs: a new element in place of one the parser wrote,
 * which a document never runs once it was parsed elsewhere. */
export let rerun = (s: Element): void => {
  let doc = s.ownerDocument
  let fresh = doc.createElement('script')
  for (let { name, value } of [...s.attributes]) fresh.setAttribute(name, value)
  fresh.textContent = s.textContent
  if (fresh.hasAttribute('src')) (fresh as HTMLScriptElement).async = false
  s.replaceWith(fresh)
}

/** A page's scripts that hold it (`data-stays`): one standing means the
 * page is left by loading the next. */
export let stays = (doc: Document): boolean =>
  !!doc.querySelector('script[data-stays]')

/** The mark on a page's script saying which deploy drew the page. */
export let DEPLOY = 'data-deploy'

// Whether two different deploys drew these pages. Laid over the other, the
// newer one's scripts would run on what the older document holds, such as a
// socket to the older deploy's code, so it is loaded whole instead.
let apart = (doc: Document, next: Document): boolean => {
  let [mine, theirs] = [doc, next].map((d) =>
    d.querySelector(`script[${DEPLOY}]`)?.getAttribute(DEPLOY)
  )
  return !!mine && !!theirs && mine != theirs
}

/**
 * Lay the page `next` over `doc`: its head and its body changed in place
 * (`morph`), the scripts it names for the first time run, and every script
 * written into it run again. `ran` holds the addresses of the scripts that
 * have run in `doc`, and gains those run now; `run` runs one; `base` is the
 * address relative ones are read against.
 */
export let swap = (
  doc: Document,
  next: Document,
  ran: Set<string>,
  run: (s: Element) => void = rerun,
  base: string = doc.baseURI,
): Tally => {
  let before = new Set(scripts(doc))
  attributes(doc.documentElement, next.documentElement, {})
  let tally = morph(doc.head, next.head, { leave: leaveInHead })
  morph(doc.body, next.body, {}, tally)
  for (let s of scripts(doc)) {
    if (s.hasAttribute(FIRST_PAINT)) continue
    let src = source(s, base)
    if (src && (before.has(s) || ran.has(src))) continue
    if (src) ran.add(src)
    run(s)
  }
  return tally
}

/** The scripts with a `src` a document has run, read against `base`. */
export let sources = (
  doc: Document,
  base: string = doc.baseURI,
): Set<string> =>
  new Set(
    scripts(doc).map((s) => source(s, base)).filter((s) => s != null),
  )

// What each element is bound as, and how to let it go, across every copy of
// a script the document runs: kept on the element, so each copy sees them.
let BOUND = Symbol.for('@yaks/ui/navigate bound')
type Holding = { [BOUND]?: Map<string, (() => void) | void> }

/**
 * Bind `e` as `name` once, across every copy of a script its document runs.
 * A script's file is named by its content, so a swap to a page a newer
 * release drew runs that release's copy of it beside the one already
 * running, over the elements the swap left in place: two bindings of one
 * element answer each event twice and draw over each other. The newer copy
 * takes the element over where the older answered how to let go (`bind`'s
 * answer), and otherwise leaves it to the older. Answers whether `bind` ran.
 */
export let hold = (
  e: Element | Document,
  name: string,
  bind: () => (() => void) | void,
): boolean => {
  let held = (e as typeof e & Holding)[BOUND] ??= new Map()
  if (held.has(name)) {
    let stop = held.get(name)
    if (!stop) return false
    stop()
  }
  held.set(name, bind())
  return true
}

/** Run `bind` over the document now and over every page a swap brings,
 * each element once, across every copy of the script (`hold`): `of`
 * selects them. For a script with a `src`, which runs once. */
export let arrived = <E extends Element>(
  of: string,
  bind: (e: E) => void,
  doc: Document = document,
): void => {
  let each = () => {
    for (let e of doc.querySelectorAll<E>(of)) hold(e, of, () => void bind(e))
  }
  each()
  doc.addEventListener(PAGE, each)
}

/** A signal aborted when the page leaves (`yak-leave`), for a script written
 * into a page to add its listeners with. */
export let leaving = (doc: Document = document): AbortSignal => {
  let leave = new AbortController()
  doc.addEventListener(LEAVE, () => leave.abort(), { once: true })
  return leave.signal
}

/** Run `then` once the frame being drawn now has painted: what a press shows
 * is drawn first, and what follows from it (a conversation threaded about
 * the app it opened, a view's script, a focus) comes in the task after. A
 * press's time ends at that frame (@yaks/timing/interaction-browser), so
 * this is work the press no longer waits on. Without frames (a document
 * beside the terminal, a test's), at once.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let ran = 0
 * afterPaint({}, () => ran++)
 * assertEquals(ran, 1)
 * ```
 */
export let afterPaint = (
  win: Partial<Pick<Window, 'requestAnimationFrame' | 'setTimeout'>> | null,
  then: () => void,
): void => {
  if (win?.requestAnimationFrame && win.setTimeout) {
    win.requestAnimationFrame(() => win.setTimeout!(then))
  } else then()
}

/** What `start` needs of the window around it: the idle callback where the
 * browser has one, else a timer stands for it. */
export type Browsing =
  & Pick<
    Window,
    'document' | 'location' | 'addEventListener' | 'fetch' | 'scrollTo'
  >
  & Partial<Pick<Window, 'requestIdleCallback'>>
  & {
    DOMParser: typeof DOMParser
    /** Whether a link belongs to this navigator. */
    follows?: (link: HTMLAnchorElement) => boolean
    /** Prepare the files of a held document while its link is on screen. */
    prepare?: (page: Document, at: URL) => void
    /** Open a READY page as a document when the current page has its own
     * scripts and styles. The address has already moved to the answer. */
    enter?: (html: string, opening: Entering) => void
  }

/** What a ready document knows about the press that opens it. */
export type Entering = {
  url: string
  from: 'held' | 'fetch'
  began: number
  wait: number
  drawn?: () => void
}

/** Where a click's time went, in milliseconds: waiting for the page whole
 * and parsed (nothing, for one already held), and laying it over the page. */
export type Phases = { wait: number; swap: number }

/** Where the page a swap drew came from: fetched on the click (`fetch`),
 * held already, fetched ahead or opened before (`held`), the answer
 * asked for after drawing a held one or a frame, laid over it (`fresh`),
 * its frame, until it comes (`framed`, `FRAME`), or drawn in place by the
 * page on screen from what the tab holds (`drawn`, `DRAW`). */
export type From = 'fetch' | 'held' | 'fresh' | 'framed' | 'drawn'

/** Heard on the document before a press or Back fetches anything, its detail
 * a `Drawing`: a page that can show `to` itself, from what the tab holds,
 * sets `draw` to do so. The navigator then moves the address and the focus
 * as it would for a page it fetched, and fetches nothing. The page stays the
 * page: nothing leaves, no script runs again, and it keeps where it was
 * scrolled; the document hears `SHOWN` in place of `PAGE`. */
export let DRAW = 'yak-draw'

/** Heard on the document once a press or Back was drawn in place (`DRAW`),
 * its detail a `Swapped`. */
export let SHOWN = 'yak-shown'

/** The detail of `DRAW`: where the press leads, and how the page on screen
 * draws it, where it can. `draw` changes the document in place, at once.
 * A view can put the content's focus after paint when it keeps its layout. */
export type Drawing = {
  to: URL
  /** The destination's fetched frame, when it supplies data for an in-place draw. */
  from?: Document
  draw?: () => void
  focusAfterPaint?: boolean
}

/** What a swap said once done: when the click was (`began`, on the clock
 * `start` was given), how long it took to the new page, in milliseconds,
 * where that time went, where the page came from, and what changed. The
 * detail of `yak-page`. */
export type Swapped = {
  ms: number
  began: number
  phases: Phases
  from: From
  tally: Tally
  url: string
}

/** A client that can put an HTML answer at its Content-Location. */
export let NAVIGATE = 'x-yak-navigate'

/** How long a page held stays good enough to draw without asking for it
 * again, in milliseconds, and how many pages are held. */
export let FRESH = 10_000
export let HELD = 24
/** How long a pointer stays over a link before its page is asked for. */
export let INTENT = 60
/** How long a page may take to come, in milliseconds, before it is asked for
 * again beside the first asking, up to three times; the first whole answer
 * wins. A connection can die with an answer's body half read, and the read
 * then never ends, nor does the browser always leave that connection by the
 * next asking. */
export let STALLED = 4_000
/** The mark on a link whose page is kept ready: asked for ahead (`AHEAD`) as
 * soon as the page holding the link is drawn and the browser is idle, and
 * held, so a press on it draws at once and asks for it again after. For a
 * page its server is slow to answer, where a finger's touch gives too little
 * head start. */
export let READY = 'data-ready'
/** A menu link whose page is held while the browser is idle, after READY
 * links. */
export let HOLD = 'data-hold'
// Bound the work a long sidebar can start in the background.
let HOLDS = 10
/** The header on an answer to a look ahead (`AHEAD`) that left out what
 * opening the page does (marking what it shows read): the page is asked for
 * again once it is opened. */
export let AGAIN = 'x-yak-again'
type Move = 'push' | 'pop' | 'replace'
type Visit = {
  to: URL
  replace?: AbortSignal
  allowed: () => boolean
  view: () => Element | null
  accepts?: (page: Document) => boolean
  result?: Promise<VisitResult>
}
export type VisitResult =
  | 'opened'
  | 'deferred'
  | 'superseded'
  | 'navigator unavailable'
  | 'different origin'
  | 'no page response'
  | 'page cannot be opened in place'
  | 'destination absent from page'
  | 'page could not be drawn'
  | `HTTP ${number}`
let VISIT = 'yak-visit'

/** Open a proposed page with the document's navigator. Check that the person
 * is still ready for it when the destination is drawn. A replacement (such
 * as search results) keeps focus and scroll, updates this history entry,
 * and holds no copy. Abort its signal when the answer is no longer needed. */
export let visit = (
  doc: Document,
  to: URL,
  allowed: Visit['allowed'],
  view: Visit['view'],
  accepts?: Visit['accepts'],
  { replace }: Pick<Visit, 'replace'> = {},
): Promise<VisitResult> => {
  let asked: Visit = { to, allowed, view, accepts, replace }
  tell(doc, VISIT, asked)
  return asked.result ?? Promise.resolve('navigator unavailable')
}

/** Heard on the document as a click sets out for a page it does not hold,
 * its detail when (`{ began }`): the frame drawn then is the click's first. */
export let GOING = 'yak-going'

/** The address accepted for this turn, before even the press is drawn. */
export let CHOOSING = 'yak-choosing'
/** Inline boot code for an initial view. On swaps the running page
 * supplies its state instead, through PREPARING. */
export let FIRST_PAINT = 'data-first-paint'
/** A document about to be laid over this one. Project page state into it
 * before any script or layout can see the held copy. */
export let PREPARING = 'yak-preparing'
export type Preparing = { page: Document; to: URL }

// Where a page's content is: what its skip link names, else its `main`.
let content = (doc: Document) => {
  let to = doc.querySelector('a.Skip[href^="#"]')?.getAttribute('href')
  return (to && to.length > 1 ? doc.getElementById(to.slice(1)) : null) ??
    doc.querySelector('main')
}

let page = (url: URL | Location) => url.pathname + url.search

// Resolve against the current address even when the document has a base.
let closeLayer = (location: Browsing['location'], to: URL) => {
  if (location.hash && location.hash != to.hash) {
    location.replace(new URL('#', location.href).href)
  }
}

// An event told to the whole document, made by its own window.
let tell = (doc: Document, type: string, detail?: unknown) => {
  let view = (doc.defaultView ?? globalThis) as typeof globalThis
  doc.dispatchEvent(new view.CustomEvent(type, { bubbles: true, detail }))
}

// Links the navigator can follow are same-origin page links in this tab.
let destination = (
  link: HTMLAnchorElement,
  base: string,
  here: string,
): URL | null => {
  if (
    link.hasAttribute('download') || (link.target && link.target != '_self')
  ) {
    return null
  }
  let to = new URL(link.getAttribute('href')!, base)
  if (to.origin != new URL(base).origin) return null
  if (page(to) == here && (to.hash || to.href.endsWith('#'))) return null
  return to
}

let followed = (
  e: MouseEvent | Event,
  base: string,
  here: string,
  readyOnly = false,
  follows?: Browsing['follows'],
): URL | null => {
  let link = (e.target as Element | null)?.closest?.('a[href]') as
    | HTMLAnchorElement
    | null
  let m = e as MouseEvent
  if (
    !link || e.defaultPrevented || m.button > 0 || m.metaKey || m.ctrlKey ||
    m.shiftKey || m.altKey || (readyOnly && !link.hasAttribute(READY)) ||
    follows?.(link) === false
  ) return null
  return destination(link, base, here)
}

/** A page answered: its document's words, parsed as it arrived so a click
 * spends nothing on that, where it was answered from, and whether it asks to
 * be asked for again once opened (`AGAIN`). */
type Answer = {
  text: string
  page: Document
  url: string
  again: boolean
  status: number
  received: number
  ray?: string
}
/** A page held: its answer, or null where it cannot be swapped in, when it
 * was asked for, whether it was only looked ahead at, whether a click has
 * taken it up, and how to stop asking for it. */
type Held = {
  answer: Promise<Answer | null>
  received?: Answer
  at: number
  ahead: boolean
  used?: boolean
  stop: AbortController
}

let enterable = (answer: Answer) =>
  answer.status >= 200 && answer.status < 300 &&
  !answer.again && !!answer.page.querySelector(`script[${TAKES}]`)

/** The mark on a link saying what the page it opens is called, and on a
 * page the title that says what the page is: a click waiting for its page
 * writes the one into the other at once (`going`). */
export let NAMES = 'data-names'
export let TITLE = 'data-title'

// What a click shows in its own frame while its page is on its way, from
// what the page holds: a layer the address opened (a phone's menu) closes,
// the link pressed takes the current link's marks in its list (its
// `aria-current` and the classes it wears for it), the page's title says
// the name the link gives its page (`NAMES`), and the content waits
// (`aria-busy`). The page, once laid over, says it all again.
let going = (win: Browsing, link: Element, to: URL) => {
  let doc = win.document
  closeLayer(win.location, to)
  let was = !link.closest('[data-sidebar]') &&
    link.closest('nav')?.querySelector('a[aria-current="page"]')
  if (was && was != link) {
    let marks = [...was.classList].filter((c) => !link.classList.contains(c))
    was.classList.remove(...marks)
    was.removeAttribute('aria-current')
    link.classList.add(...marks)
    link.setAttribute('aria-current', 'page')
  }
  let names = link.getAttribute(NAMES)
  let title = names && doc.querySelector(`[${TITLE}]`)
  if (title) title.textContent = names
  content(doc)?.setAttribute('aria-busy', 'true')
}

/** The mark on a template holding the frame the pages under a path share,
 * its value the path (`/admin`), or several space-separated paths. The
 * template holds what those pages show before their own content, such as a
 * heading over an empty body. A press on a link
 * to one of them whose page has not come yet, held or not, puts the frame
 * in place of what stands beside the template, in the press's own frame,
 * its titles (`TITLE`) saying what the link names its page (`NAMES`), and
 * lays the page over it when it comes. */
export let FRAME = 'data-frame'

// The frame of the page at `to`, where the page on screen holds one.
let frameOf = (doc: Document, to: URL) =>
  [...doc.querySelectorAll<HTMLTemplateElement>(`template[${FRAME}]`)]
    .find((t) => {
      return t.getAttribute(FRAME)!.split(/\s+/).some((under) =>
        under && (to.pathname == under || to.pathname.startsWith(`${under}/`))
      )
    })

// Put `frame` in place of what stands beside it, titled `names`.
let framed = (frame: HTMLTemplateElement, names?: string | null): Tally => {
  let region = frame.parentElement!
  let made = frame.content.cloneNode(true) as DocumentFragment
  if (names != null) {
    for (let title of made.querySelectorAll(`[${TITLE}]`)) {
      title.textContent = names
    }
  }
  let frames = [...region.children].filter((e) =>
    e.matches(`template[${FRAME}]`)
  )
  let tally = {
    kept: frames.length,
    made: made.childNodes.length,
    dropped: region.childNodes.length - frames.length,
  }
  // Another press or Back may need a different frame before this page comes.
  region.replaceChildren(...frames, made)
  return tally
}

/**
 * Follow the links of `win`'s pages in place: a click on a link to another
 * page of the same origin, and Back and Forward between such pages, `swap`
 * it in. The new page's content (`content`) starts at its top and takes the
 * focus, as a new document would. Answers `go`, which visits an address the
 * same way.
 *
 * A page is drawn in the frame of the click when it is held: opened before
 * (the `HELD` opened last), or fetched ahead, one at a time, as a pointer
 * rests on its link, presses it, a finger touches it or the keyboard comes
 * to it (`AHEAD`), and let go of if the pointer moves on before it arrives.
 * A held page older than `FRESH`, or one whose answer asked (`AGAIN`), is
 * asked for again once drawn, and laid over what was drawn where it
 * changed. A click on a page not held draws what it can of that page at
 * once, from what the page holds (`going`), and its frame where the page
 * holds one (`FRAME`), and the rest when it comes.
 * Links marked `READY` or `HOLD` are asked for as the browser idles.
 * A page with its own document scripts can supply `enter` to open only its
 * READY links this way, keeping that document's ordinary links with the
 * browser. Each usable answer stands until a refresh replaces it or the
 * server no longer serves the page.
 * A page that draws the address itself (`DRAW`) is drawn in place, with no
 * fetch. Sending a form makes every held page old: still drawn at once, and
 * asked for again.
 */
export let start = (
  win: Browsing,
  history: HistoryPort,
  now: Clock['now'] = () => performance.now(),
  after: Clock['after'] = system.after,
): (
  to: URL,
  pop?: boolean,
  pressed?: Result,
  began?: number,
) => Promise<void> => {
  let doc = win.document
  let ran = sources(doc, win.location.href)
  let here = page(win.location)
  let turn = 0
  let pages = new Map<string, Held>()
  let warmLink = warmer(win, now, FRESH, HELD)
  // Back and Forward have already moved the address: the page loads there.
  let load = (to: URL, pop = false) =>
    pop ? win.location.replace(to.href) : win.location.assign(to.href)
  let fetched = async (
    to: URL,
    ahead: boolean,
    signal: AbortSignal,
    denied: () => void,
  ): Promise<Answer | null> => {
    let stop = new AbortController()
    let quit = () => stop.abort()
    signal.addEventListener('abort', quit, { once: true })
    if (signal.aborted) quit()
    let read = async () => {
      try {
        let answer = await win.fetch(to.href, {
          headers: {
            accept: 'text/html',
            [NAVIGATE]: '1',
            ...ahead ? { [AHEAD]: 'prefetch' } : {},
          },
          credentials: 'same-origin',
          signal: stop.signal,
        })
        let html = answer.headers.get('content-type')?.includes('text/html')
        return { answer, text: html ? await answer.text() : null }
      } catch {
        return null
      }
    }
    // Asked at once, then after one, two and three times `STALLED`.
    let time = { now, after }
    let got = await hedge(() => hedge(read, STALLED, time), 2 * STALLED, time)
    signal.removeEventListener('abort', quit)
    quit()
    if (!got) return null
    let { answer, text } = got
    if ([401, 403, 404, 410].includes(answer.status)) denied()
    if (text == null) return null
    let url = new URL(answer.url || to.href)
    if (url.origin != to.origin) return null
    let location = answer.ok && answer.headers.get('content-location')
    let at = location && parseUrl(location, url)
    if (at && at.origin == url.origin) url = at
    let received = now()
    let page = new win.DOMParser().parseFromString(text, 'text/html')
    let again = answer.headers.has(AGAIN)
    let held = {
      text,
      page,
      url: url.href,
      again,
      status: answer.status,
      received,
      ray: rayOf(answer.headers.get('cf-ray')),
    }
    if (!signal.aborted && win.prepare && enterable(held)) {
      try {
        win.prepare(page, url)
      } catch (error) {
        globalThis.reportError?.(error)
      }
    }
    return held
  }
  let keep = (key: string, held: Held) => {
    pages.delete(key)
    pages.set(key, held)
    for (let old of pages.keys()) {
      if (pages.size <= HELD) break
      pages.delete(old)
    }
  }
  let ask = (to: URL, ahead = false, previous?: Held): Held => {
    let key = page(to)
    let stop = new AbortController()
    let held: Held = {
      answer: fetched(to, ahead, stop.signal, () => {
        if (previous && pages.get(key) == previous) pages.delete(key)
      }),
      at: now(),
      ahead,
      stop,
    }
    if (!previous) keep(key, held)
    held.answer.then((answer) => {
      if (answer) held.received = answer
      if (pages.get(key) != (previous ?? held)) return
      if (!previous) {
        if (!answer) pages.delete(key)
      } else if (answer && enterable(answer)) {
        keep(key, held)
      } else if (answer && answer.status >= 200 && answer.status < 300) {
        pages.delete(key)
      }
    })
    return held
  }
  let fresh = (held: Held | undefined): held is Held =>
    !!held && now() - held.at < FRESH
  // Put the page at `at` on screen by `change`, as a new document comes: the
  // page leaving hears it, the address moves, the content starts at its top
  // and takes the focus, and the page that came hears it; false where it
  // cannot be. A page drawn in place (`DRAW`) leaves nothing and keeps its
  // scroll.
  let land = (
    at: URL,
    change: () => Tally,
    from: From,
    began: number,
    wait: number,
    move: Move,
    focusAfterPaint = false,
  ) => {
    let lap = now()
    let fetched = from != 'drawn'
    let first = from != 'fresh'
    let tally: Tally
    try {
      if (fetched) tell(doc, LEAVE)
      // The focus, which moves to the content below, lets go first. A focused
      // node the change removes (the pressed link) makes the browser restyle
      // the whole page there and then to move the focus off it: 40–75 ms of
      // a press on a page of 4,000 elements.
      if (first && move == 'push') {
        ;(doc.activeElement as HTMLElement | null)?.blur?.()
      }
      tally = change()
    } catch (error) {
      // A page half laid over is no page: the next loads as a document, and
      // the reporter hears why (M-37965).
      globalThis.reportError?.(error)
      return false
    }
    // A layer the old address opened (`#menu`, shown by `:target`) closes,
    // as it would on a new document: writing history leaves `:target` be.
    if (first) closeLayer(win.location, at)
    if (first && move != 'pop') {
      history.write(
        { path: at.pathname + at.search + at.hash, state: null },
        move == 'replace',
      )
    }
    here = page(at)
    if (first && move == 'push') {
      let target = at.hash &&
        doc.getElementById(decodeURIComponent(at.hash.slice(1)))
      let main = content(doc) as HTMLElement | null
      if (target) target.scrollIntoView()
      else if (fetched) {
        win.scrollTo({ top: 0, left: 0, behavior: 'instant' })
        if (main) main.scrollTop = 0
      }
      if (main && focusAfterPaint) {
        let focused = doc.activeElement
        let mine = turn
        afterPaint(doc.defaultView, () => {
          let active = doc.activeElement
          if (
            mine == turn && main.isConnected &&
            (active == focused || active == doc.body || !active)
          ) {
            main.focus({ preventScroll: true })
          }
        })
      } else main?.focus?.({ preventScroll: true })
    }
    let end = now()
    let phases = { wait, swap: end - lap }
    let detail: Swapped = {
      ms: end - began,
      began,
      phases,
      from,
      tally,
      url: at.href,
    }
    tell(doc, fetched ? PAGE : SHOWN, detail)
    readying()
    return true
  }
  // Draw `answer` as the page at `to`; false where it cannot be.
  let draw = (
    to: URL,
    answer: Answer,
    from: From,
    began: number,
    wait: number,
    move: Move,
    visit?: Visit,
  ) => {
    if (!answer.page.querySelector(`script[${TAKES}]`)) return false
    if (apart(doc, answer.page)) return false
    let at = new URL(answer.url)
    at.hash = to.hash
    let change = () => {
      tell(doc, PREPARING, { page: answer.page, to: at })
      return swap(doc, answer.page, ran, rerun, at.href)
    }
    let drawn = land(at, change, from, began, wait, move)
    if (drawn && visit) slideIn(visit.view())
    return drawn
  }
  // The page at `to` laid over its frame as it comes, pressed at `began`, or
  // loaded where it cannot be; left be where another press came since.
  let laid = async (to: URL, using: Held, began: number, mine: number) => {
    let answer = await using.answer
    if (mine != turn) return
    let wait = answer ? Math.max(0, answer.received - began) : 0
    if (!answer || !draw(to, answer, 'fresh', began, wait, 'pop')) {
      load(answer ? new URL(answer.url) : to, true)
    }
  }
  // How the page on screen draws `to` itself, where it can (`DRAW`).
  let drawing = (to: URL, from?: Document) => {
    let asked: Drawing = { to, from }
    tell(doc, DRAW, asked)
    let own = asked.draw
    return own && {
      change: () => (own(), { kept: 0, made: 0, dropped: 0 }),
      focusAfterPaint: asked.focusAfterPaint,
    }
  }
  // A page that holds itself (`data-stays`) is left by loading `to` whole,
  // with the frame of `to` drawn in the press's own frame where it holds one:
  // the next document takes 150 ms or more to paint, more after a deploy.
  // The address and the page's scripts are the next document's to move.
  // A page asked for and still on its way is let go of first: the browser
  // holds its own load of an address while a request for it is open, then
  // asks again for a page it may not keep, as a support thread opened from a
  // staying Updates page waited 1.5 s on its own look ahead before being
  // asked for again.
  let leave = (
    to: URL,
    pop: boolean,
    pressed?: Result,
    names?: string | null,
  ) => {
    let held = pages.get(page(to))
    if (held && !held.received) {
      held.stop.abort()
      pages.delete(page(to))
    }
    let frame = frameOf(doc, to)
    try {
      if (frame) framed(frame, names)
    } catch (error) {
      globalThis.reportError?.(error)
      frame = undefined
    }
    if (frame) pressed?.drawn(0)
    else pressed?.leaving()
    load(to, pop)
  }
  let go = async (
    to: URL,
    pop = false,
    pressed?: Result,
    began = now(),
    own = drawing(to),
    names?: string | null,
  ) => {
    let mine = ++turn
    tell(doc, CHOOSING, to)
    let move: Move = pop ? 'pop' : 'push'
    if (
      own &&
      land(
        new URL(to),
        own.change,
        'drawn',
        began,
        0,
        move,
        own.focusAfterPaint,
      )
    ) {
      return pressed?.drawn(0)
    }
    if (stays(doc)) return leave(to, pop, pressed, names)
    let held = pages.get(page(to))
    if (win.enter && !held) {
      pressed?.leaving()
      return load(to, pop)
    }
    let from: Entering['from'] = held?.received ? 'held' : 'fetch'
    // Taken up before anything moves the focus, which lets go of a look
    // ahead nobody took up (`left`).
    let using = held ?? ask(to)
    using.used = true
    // Its frame now, and the page laid over it as it comes, the address
    // already moved.
    let frame = !win.enter && !held?.received && frameOf(doc, to)
    if (
      frame &&
      land(new URL(to), () => framed(frame, names), 'framed', began, 0, move)
    ) {
      pressed?.drawn(0)
      return laid(to, using, began, mine)
    }
    let answer = await using.answer
    if (mine != turn) return pressed?.cancel()
    let wait = answer ? Math.max(0, answer.received - began) : 0
    if (win.enter && answer && enterable(answer)) {
      let at = new URL(answer.url)
      at.hash = to.hash
      history.write({ path: page(at) + at.hash, state: null })
      try {
        closed = true
        stopRefresh?.()
        return win.enter(answer.text, {
          url: at.href,
          from,
          began,
          wait,
          drawn: pressed && (() => pressed.drawn(wait, answer.ray)),
        })
      } catch (error) {
        globalThis.reportError?.(error)
        pressed?.leaving()
        return load(at, true)
      }
    }
    if (
      win.enter || !answer ||
      !draw(to, answer, from, began, wait, move)
    ) {
      pressed?.leaving()
      return load(answer ? new URL(answer.url) : to, pop)
    }
    pressed?.drawn(wait, answer.ray)
    if (!held || (fresh(held) && !(held.ahead && answer.again))) return
    let again = now()
    let newer = await ask(to).answer
    if (mine != turn || !newer || newer.text == answer.text) return
    // The page is already on screen, so a newer deploy waits for the next
    // link rather than reloading it under the person.
    if (apart(doc, newer.page)) return
    if (!draw(to, newer, 'fresh', again, now() - again, 'pop')) {
      load(new URL(newer.url), true)
    }
  }
  doc.addEventListener(VISIT, (event) => {
    let asked = (event as CustomEvent<Visit>).detail
    let { to, allowed, view, accepts, replace } = asked
    let move: Move = replace ? 'replace' : 'push'
    let ready = () => !replace?.aborted && allowed() && !stays(doc)
    asked.result = (async (): Promise<VisitResult> => {
      if (to.origin != win.location.origin) return 'different origin'
      if (replace?.aborted || !allowed()) return 'deferred'
      if (to.href == win.location.href) return 'opened'
      let began = now()
      let show = (
        own: NonNullable<ReturnType<typeof drawing>>,
        wait: number,
      ): VisitResult => {
        let shown = land(to, own.change, 'drawn', began, wait, move)
        if (shown) slideIn(view())
        return shown ? 'opened' : 'page could not be drawn'
      }
      // A page that draws `to` itself is not left, so nothing holds it.
      let own = drawing(to)
      if (own) {
        turn++
        return show(own, 0)
      }
      if (!ready()) return 'deferred'
      let mine = ++turn
      let held = replace ? undefined : pages.get(page(to))
      let using = held
      let answer: Answer | null
      if (replace) {
        answer = await fetched(to, false, replace, () => {})
      } else {
        using ??= ask(to)
        using.used = true
        answer = await using.answer
      }
      if (mine != turn) return 'superseded'
      if (!ready()) return 'deferred'
      if (
        held &&
        (!answer || !enterable(answer) || accepts?.(answer.page) === false)
      ) {
        using = ask(to)
        using.used = true
        answer = await using.answer
      }
      if (mine != turn) return 'superseded'
      if (!ready()) return 'deferred'
      if (!answer) return 'no page response'
      if (answer.status < 200 || answer.status >= 300) {
        return `HTTP ${answer.status}`
      }
      if (!enterable(answer)) return 'page cannot be opened in place'
      if (accepts?.(answer.page) === false) {
        if (pages.get(page(to)) == using) pages.delete(page(to))
        return 'destination absent from page'
      }
      if (apart(doc, answer.page)) return 'deferred'
      let wait = now() - began
      own = drawing(to, answer.page)
      if (own) return show(own, wait)
      return draw(to, answer, 'fetch', began, wait, move, asked)
        ? 'opened'
        : 'page could not be drawn'
    })()
  })
  let readyLinks = () => {
    let linked = (mark: string) =>
      [...doc.querySelectorAll<HTMLAnchorElement>(`a[${mark}][href]`)]
        .filter((link) => !link.closest('[hidden]'))
    let targets = new Map<string, URL>()
    let add = (mark: string, most: number) => {
      for (let link of linked(mark)) {
        if (most <= 0) break
        let to = destination(link, win.location.href, here)
        if (!to) continue
        let key = page(to)
        if (key == here || targets.has(key) || drawing(to)) continue
        targets.set(key, to)
        most--
      }
    }
    add(READY, Infinity)
    if (!win.enter) {
      add(HOLD, HOLDS)
      for (let link of linked(WARM).slice(0, HOLDS)) warmLink(link)
    }
    return targets
  }
  let closed = false, warming = false
  let stopRefresh: (() => void) | undefined
  let visible = () => doc.visibilityState != 'hidden'
  let warm = async () => {
    let from: string
    do {
      from = here
      if (closed || stays(doc) || !visible()) break
      for (let [key, to] of readyLinks()) {
        if (closed || from != here || stays(doc) || !visible()) break
        if (drawing(to)) continue
        let held = pages.get(key)
        if (!held || (win.enter && held.received && !fresh(held))) {
          await ask(to, true, held).answer
        }
      }
    } while (from != here)
    warming = false
    if (
      win.enter && !closed && visible() &&
      doc.querySelector(`a[${READY}][href]`)
    ) {
      stopRefresh = after(FRESH, readying)
    }
  }
  let readying = () => {
    if (closed || warming) return
    stopRefresh?.()
    warming = true
    if (win.enter) void warm()
    else if (win.requestIdleCallback) win.requestIdleCallback(() => void warm())
    else after(0, () => void warm())
  }
  doc.addEventListener('visibilitychange', () => {
    if (!visible()) stopRefresh?.()
    else readying()
  })
  win.addEventListener('pageshow', (e: PageTransitionEvent) => {
    if (e.persisted) readying()
  })
  if (win.enter || doc.readyState == 'complete') readying()
  else {
    // The page's other modules register its in-place views as it loads.
    doc.addEventListener('DOMContentLoaded', readying, { once: true })
    win.addEventListener('load', readying, { once: true })
  }
  // The one page being looked ahead at, which a pointer moving on, or
  // another look ahead, lets go of unless a click took it up.
  let looking: { key: string; held: Held } | undefined
  let drop = () => {
    if (!looking) return
    let { key, held } = looking
    looking = undefined
    if (held.used) return
    held.stop.abort()
    if (pages.get(key) == held) pages.delete(key)
  }
  let ahead = (e: Event) => {
    let link = (e.target as Element | null)?.closest?.(`a[${WARM}][href]`)
    if (link && !e.defaultPrevented) warmLink(link)
    let to = followed(e, win.location.href, here, !!win.enter, win.follows)
    // A page that stays is left by loading the next whole (`leave`), so
    // nothing asked ahead would be drawn.
    if (!to || stays(doc) || pages.has(page(to)) || drawing(to)) return
    drop()
    let key = page(to), held = ask(to, true)
    looking = { key, held }
    held.answer.then(() => looking?.held == held && (looking = undefined))
  }
  // A pointer passing over a link on its way elsewhere does not ask for it;
  // one that stays `INTENT` milliseconds, or presses, does.
  let hovering: ReturnType<typeof setTimeout> | undefined
  win.addEventListener('pointerover', (e: PointerEvent) => {
    if (e.pointerType != 'mouse') return
    clearTimeout(hovering)
    hovering = setTimeout(() => ahead(e), INTENT)
  })
  // Leaving the link (or the keyboard leaving it) before its page came.
  let left = (e: Event) => {
    let link = (e.target as Element | null)?.closest?.('a[href]')
    let into = (e as MouseEvent).relatedTarget as Node | null
    if (!link || (into && link.contains(into))) return
    clearTimeout(hovering)
    let to = new URL(link.getAttribute('href')!, win.location.href)
    if (looking?.key == page(to)) drop()
  }
  win.addEventListener('pointerout', (e: PointerEvent) => {
    if (e.pointerType == 'mouse') left(e)
  })
  win.addEventListener('focusout', left)
  // A touch the browser takes for a scroll is no press.
  win.addEventListener('pointercancel', left)
  win.addEventListener('focusin', ahead)
  win.addEventListener('mousedown', ahead)
  win.addEventListener('touchstart', ahead, { passive: true })
  win.addEventListener('submit', () => {
    for (let held of pages.values()) held.at = -Infinity
  })
  win.addEventListener('click', (e: MouseEvent) => {
    let began = Math.min(now(), e.timeStamp)
    let to = followed(e, win.location.href, here, !!win.enter, win.follows)
    if (!to) return
    let pressed = result(doc, e)
    e.preventDefault()
    let own = drawing(to)
    let link = (e.target as Element).closest('a[href]')!
    if (!own && (stays(doc) || !pages.get(page(to))?.received)) {
      going(win, link, to)
      tell(doc, GOING, { began })
    }
    go(to, false, pressed, began, own, link.getAttribute(NAMES))
  })
  if (!win.enter) {
    history.listen(({ path }) => {
      let to = new URL(path, win.location.href)
      if (page(to) == here) return
      go(to, true)
    })
  }
  return go
}
