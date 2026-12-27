// A page rendered for app_preview: a draft, or the released app. The rendering is yak-browser's (workers/yak/browser),
// the Worker behind the BROWSER binding, so puppeteer and axe-core are never
// in this Worker's script: every isolate compiles that, a page view's included.
import { type Clock, sleep, system } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import type { Bound as Fetcher } from '@yaks/workerd/fetch'
import { type Bucket, patient } from '@yaks/blob/object'
import { background, caught } from '@yaks/workerd/defects'
import type { Checked } from './preview-audit.ts'
import {
  bounded,
  type BrowseFrame,
  browseReply,
  BrowserTimeout,
  type BrowserTiming,
  type BrowseVisit,
  type Fault,
  previewReply,
  type Rendered,
  type Reply,
  type Result,
  type Visit,
} from './visit.ts'

import {
  BROWSE_ID,
  type Frame,
  IncompleteBrowse,
  keeping,
  mapped,
  packet,
  PROGRESS,
  WIRE,
} from './visit-wire.ts'

type Env = { BROWSER?: Fetcher; CLOCK?: Clock; BLOBS: Pick<Bucket, 'put'> }

// A failure yak-browser answered, raised here with the stack it had there.
let relayed = ({ failed, stack, timeout, counted }: Fault) =>
  Object.assign(new Error(failed), { timeout, counted }, stack ? { stack } : {})

export let timedOut = (error: unknown): boolean =>
  error instanceof BrowserTimeout ||
  (error instanceof Error && 'timeout' in error && error.timeout === true)

// yak-browser's answer: a render, or a failure it reports as a 500.
let answered = async (r: Response) => {
  let said = await r.json().catch(() => null) as Reply | null
  if (said && (r.ok || 'failed' in said)) return said
  throw new Error(`yak-browser ${r.status}`)
}

/**
 * What yak-browser saw of a visit, charged through `used` the browser time it
 * held, failing or not; the time this waited when it could not say. A
 * preview's `timed` hears where that time went, refused or not. An
 * accessibility check that failed stays the visit's own result and is reported
 * here, for the tracker to hear, tagged with `where` the visit was of.
 */
export let seen = async (
  env: Pick<Env, 'BROWSER' | 'CLOCK'>,
  visit: Visit,
  used: (duration: number) => Promise<void> = () => Promise.resolve(),
  where: Record<string, string> = {},
  timed?: (timing: BrowserTiming) => void,
): Promise<Rendered> => {
  if (!env.BROWSER) {
    throw new Error('No browser is set up on this platform')
  }
  let time = env.CLOCK ?? system
  let start = time.now()
  let said: Reply | undefined
  try {
    let browser = env.BROWSER
    said = await bounded(
      time,
      visit.audit === false ? browseReply(visit) : previewReply(visit),
      () => 'Waiting for the browser service to answer',
      async (signal) =>
        answered(
          await browser.fetch(
            new Request('https://browser.invalid/', {
              method: 'POST',
              body: JSON.stringify(visit),
              signal,
            }),
          ),
        ),
    )
  } finally {
    await used(said?.duration ?? Math.max(0, time.now() - start))
  }
  report(said, where)
  if (said.browserTiming) timed?.(said.browserTiming)
  let { faults: _faults, ...reply } = said
  if ('failed' in reply) {
    if (reply.refusal) {
      let summary = reply.refusalSummary ?? reply.failed
      let detail = reply.refusalSummary
        ? reply.failed.slice(summary.length + 1)
        : undefined
      throw new CallError(reply.refusal, summary, detail)
    }
    throw relayed(reply)
  }
  if (reply.accessibility && 'failed' in reply.accessibility) {
    caught(new Error(reply.accessibility.failed), {
      request: 'app_preview accessibility',
      ...where,
    })
  }
  return reply
}

let report = (said: Result, where: Record<string, string>) => {
  for (let fault of said.faults ?? []) caught(relayed(fault), where)
}

// A browse reply is kept by its id once it ends, so a caller whose stream was
// lost between here and the caller fetches it again rather than losing the
// visit (@yaks/admin/browse-door `keptReply`). The bucket's `browse-replies` lifecycle rule
// expires them (README.md, "Everything set by hand").
let KEPT = 'browse-replies/'
let KEPT_BYTES = 16 * 1024 * 1024
export let keptKey = (person: string, id: string): string =>
  `${KEPT}${person}/${id}`

export let browseStream = async (
  env: Pick<Env, 'BROWSER' | 'CLOCK' | 'BLOBS'>,
  visit: Frame<BrowseVisit>,
  where: Record<string, string>,
  progress: boolean,
): Promise<Response> => {
  if (!env.BROWSER) {
    throw new Error('No browser is set up on this platform')
  }
  let transfer = visit.size != null
  let id = where.browse_id
  let time = env.CLOCK ?? system
  let began = time.now()
  let browser = env.BROWSER
  let r = await bounded(
    time,
    browseReply(visit.head),
    () => 'Waiting for the browser service to open its stream',
    (signal) =>
      browser.fetch(
        new Request('https://browser.invalid/', {
          method: 'POST',
          headers: {
            accept: WIRE,
            'content-type': transfer ? WIRE : 'application/json',
            ...progress ? { [PROGRESS]: '1' } : {},
            ...id ? { [BROWSE_ID]: id } : {},
          },
          body: transfer ? packet(visit) : JSON.stringify(visit.head),
          signal,
        }),
      ),
  )
  if (r.headers.get('content-type') != WIRE) {
    await r.body?.cancel()
    throw new Error(
      'The browser service did not return a browse stream. Try again.',
    )
  }
  let headersAt = time.now() - began
  let last = 'headers'
  let body = mapped<BrowseFrame>(
    r.body,
    (frame) => {
      last = frame.kind == 'progress' ? frame.stage : frame.kind
      if (frame.kind == 'result') {
        if (id) {
          console.log({
            message: 'Browse kernel received the result',
            browse_id: id,
            headers_ms: headersAt,
            result_ms: time.now() - began,
          })
        }
        let { faults: _faults, ...result } = frame.result
        report(frame.result, where)
        if ('failed' in result && !result.refusal) {
          caught(relayed(result), where)
        }
        return { kind: 'result', result }
      }
      return frame
    },
    (e) =>
      caught(
        new IncompleteBrowse('Browse result was lost at the browser binding', {
          cause: e,
        }),
        {
          ...where,
          browse_stage: last,
          browse_headers_ms: String(headersAt),
          browse_elapsed_ms: String(time.now() - began),
        },
      ),
  )
  let headers = new Headers({ 'content-type': WIRE })
  if (r.headers.get(PROGRESS) == '1') headers.set(PROGRESS, '1')
  let blobs = env.BLOBS
  let person = where.browse_caller
  if (!id || !person || !blobs) return new Response(body, { headers })
  let kept = keeping(
    body,
    KEPT_BYTES,
    (bytes) =>
      patient(
        () => blobs.put(keptKey(person, id), bytes),
        (ms) => sleep(ms, undefined, time),
      ).then(
        () => {},
        (e) => caught(e, { ...where, browse_stage: 'keeping the reply' }),
      ),
  )
  background(kept.done)
  return new Response(kept.body, { headers })
}

/** A render for app_preview: what {@link seen} answers, its accessibility
 * always checked. */
export let render = async (
  env: Pick<Env, 'BROWSER' | 'CLOCK'>,
  visit: Visit,
  used?: (duration: number) => Promise<void>,
  where?: Record<string, string>,
  timed?: (timing: BrowserTiming) => void,
): Promise<Rendered & { accessibility: Checked }> => {
  let said = await seen(env, { ...visit, audit: true }, used, where, timed)
  let { accessibility } = said
  if (!accessibility) throw new Error('yak-browser ran no accessibility check')
  return { ...said, accessibility }
}
