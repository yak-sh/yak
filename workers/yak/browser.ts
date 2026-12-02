// A page rendered for app_preview: a draft, or the released app. The rendering is yak-browser's (browser/),
// the Worker behind the BROWSER binding, so puppeteer and axe-core are never
// in this Worker's script: every isolate compiles that, a page view's included.
import { system } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import type { Env } from './env.ts'
import { caught } from './defects.ts'
import type { Checked } from '@yaks/platform/preview-audit'
import {
  bounded,
  BROWSE_REPLY,
  type BrowseFrame,
  BrowserTimeout,
  type BrowseVisit,
  type Fault,
  previewReply,
  type Rendered,
  type Reply,
  type Result,
  type Visit,
  waitRoom,
} from '@yaks/platform/browser-visit'

import {
  BROWSE_ID,
  type Frame,
  IncompleteBrowse,
  mapped,
  packet,
  PROGRESS,
  WIRE,
} from '@yaks/platform/browser-wire'

// A failure yak-browser answered, raised here with the stack it had there.
let relayed = ({ failed, stack, timeout }: Fault) =>
  Object.assign(new Error(failed), { timeout }, stack ? { stack } : {})

export let timedOut = (error: unknown) =>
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
 * held, failing or not; the time this waited when it could not say. An
 * accessibility check that failed stays the visit's own result and is reported
 * here, for the tracker to hear, tagged with `where` the visit was of.
 */
export let seen = async (
  env: Pick<Env, 'BROWSER' | 'CLOCK'>,
  visit: Visit,
  used: (duration: number) => Promise<void> = () => Promise.resolve(),
  where: Record<string, string> = {},
): Promise<Rendered> => {
  if (!env.BROWSER) {
    throw new Error('Cloudflare Browser Rendering is not configured')
  }
  let time = env.CLOCK ?? system
  let start = time.now()
  let said: Reply | undefined
  try {
    let browser = env.BROWSER
    said = await bounded(
      time,
      visit.audit === false
        ? BROWSE_REPLY + waitRoom(visit)
        : previewReply(visit),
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

export let browseStream = async (
  env: Pick<Env, 'BROWSER' | 'CLOCK'>,
  visit: Frame<BrowseVisit>,
  where: Record<string, string>,
  progress: boolean,
) => {
  if (!env.BROWSER) {
    throw new Error('Cloudflare Browser Rendering is not configured')
  }
  let transfer = visit.size != null
  let id = where.browse_id
  let time = env.CLOCK ?? system
  let began = time.now()
  let browser = env.BROWSER
  let r = await bounded(
    time,
    BROWSE_REPLY + waitRoom(visit.head),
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
  return new Response(body, { headers })
}

/** A render for app_preview: what {@link seen} answers, its accessibility
 * always checked. */
export let render = async (
  env: Pick<Env, 'BROWSER' | 'CLOCK'>,
  visit: Visit,
  used?: (duration: number) => Promise<void>,
  where?: Record<string, string>,
): Promise<Rendered & { accessibility: Checked }> => {
  let said = await seen(env, { ...visit, audit: true }, used, where)
  let { accessibility } = said
  if (!accessibility) throw new Error('yak-browser ran no accessibility check')
  return { ...said, accessibility }
}
