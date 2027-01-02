// The recorder: rrweb, told what never to record (./privacy.ts), sending what
// happened in the page as gzipped chunks (mod.ts `Chunk`) every few seconds
// and when the tab is hidden. Loaded by the gate (./start.ts) only for a tab
// that is recorded.
//
// Every input's value is masked; text is shown only inside `show`, and never
// in anything editable; what `block` names is an empty box of its size;
// scripts, comments and head metadata are left out; canvases, fonts and
// images are not copied (an image is its address). A page brought in place
// (@yaks/ui/navigate's `yak-page`) starts a new page view in the same
// session, from a new snapshot. The post carries the site's own cookies, by
// which its door may say what brought the browser (mod.ts `answer`).
import { record as rrweb } from '@rrweb/record'
import type { eventWithTime } from '@rrweb/types'
import {
  BLOCKED,
  masking,
  PAUSE,
  PRIVACY,
  type Privacy,
  type Recorded,
  scrub,
  shows,
  siteOf,
  skipped,
  withoutCredentials,
} from './privacy.ts'
import type { Chunk, Click } from './mod.ts'

/** What the gate hands the recorder. */
export type Recording = Privacy & { to: string; session: string }

// How often a page view's events are sent. The first snapshot is sent as soon
// as it is taken, so a visit that leaves within seconds, most of a home
// page's, still leaves its page view: a flush begun as the tab hides may
// never finish its gzip before the page is gone.
let EVERY = 10_000
// The most a post the browser keeps sending after the page is gone may carry.
let KEPT = 60_000

let gzipped = (text: string) =>
  new Response(
    new Blob([text]).stream().pipeThrough(new CompressionStream!('gzip')),
  ).blob()

let px = (n: number) => Math.max(0, Math.round(n))

/** Record this page for `r.session` until it is closed. */
export let record = (r: Recording): void => {
  let root = document.documentElement
  let events: Chunk['events'] = []
  let clicks: Click[] = []
  let view = { id: '', at: 0, path: '', from: '', seq: 0, n: 0 }
  // The site that linked to this document, said by its first page view alone.
  let from = siteOf(document.referrer, location.host)
  let depth = 0
  let stop: (() => void) | undefined
  let on = false
  let paused = () =>
    root.hasAttribute(PAUSE) || skipped(location.pathname, r.skip)
  let begin = () => {
    view = {
      id: crypto.randomUUID(),
      at: Date.now(),
      path: location.pathname.slice(0, 200),
      from,
      seq: 0,
      n: 0,
    }
    from = ''
    depth = 0
    seen()
  }
  let seen = () => {
    let page = root.scrollHeight || 1
    depth = Math.max(depth, Math.min(1, (scrollY + innerHeight) / page))
  }
  let flush = async () => {
    if (!on || (!events.length && !clicks.length)) return
    let chunk: Chunk = {
      session: r.session,
      view: view.id,
      seq: view.seq++,
      path: view.path,
      ...view.from ? { from: view.from } : {},
      at: view.at,
      width: px(innerWidth),
      height: px(innerHeight),
      page: px(root.scrollHeight),
      depth: Math.round(depth * 1000) / 1000,
      clicks: clicks.splice(0),
      events: events.splice(0),
    }
    let body = await gzipped(JSON.stringify(chunk))
    await fetch(r.to, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/gzip' },
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      keepalive: body.size < KEPT,
    }).catch(() => {})
  }
  // Whether the element rrweb names by `id` is shown as written.
  let shownAt = (id: number) => {
    let node = rrweb.mirror.getNode(id)
    return shows(r.show, node instanceof Element ? node : null)
  }
  let start = () => {
    if (on || paused()) return
    on = true
    begin()
    stop = rrweb({
      emit: (e: eventWithTime) => {
        if (on && !paused()) {
          events.push(
            withoutCredentials(scrub(e as eventWithTime & Recorded, shownAt)),
          )
        }
      },
      maskAllInputs: true,
      maskTextSelector: '*',
      maskTextFn: masking(r.show),
      blockSelector: [BLOCKED, r.block].filter(Boolean).join(', '),
      slimDOMOptions: 'all',
      recordCanvas: false,
      collectFonts: false,
      inlineImages: false,
      sampling: { mousemove: 100, scroll: 150, input: 'last' },
    })
    void flush()
  }
  let suspend = () => {
    void flush()
    on = false
    stop?.()
    stop = undefined
  }
  start()
  addEventListener('click', (e) => {
    if (on && !paused()) {
      clicks.push({ n: view.n++, x: px(e.pageX), y: px(e.pageY) })
    }
  }, { capture: true, passive: true })
  addEventListener('scroll', seen, { passive: true })
  setInterval(() => void flush(), EVERY)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState == 'hidden') void flush()
  })
  document.addEventListener(PRIVACY, () => paused() ? suspend() : start())
  document.addEventListener('yak-preparing', (event) => {
    let to = (event as CustomEvent<{ to: URL }>).detail?.to
    if (to && skipped(to.pathname, r.skip)) suspend()
  })
  let nextPage = () => {
    suspend()
    start()
  }
  document.addEventListener('yak-page', nextPage)
  document.addEventListener('yak-shown', nextPage)
}
