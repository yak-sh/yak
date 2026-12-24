// Capture an app failure and its independently resolved platform copy.
import { derivedEid } from '@yaks/graph/identity'
import type { Comp } from '@yaks/graph'
import { reportId } from './app-hit.ts'
import { bugEid, faultOf } from './fault.ts'
import {
  type Break,
  capture,
  normalize,
  origin,
  redacted,
  type Sink,
} from './report.ts'

type DispatchTiming = {
  id: string
  caller: string
  stage: string
  started: number
  elapsed: number
  attempts: unknown[]
}

/** An HTTP failure the app answered has no app stack. Its reporting frame
 * belongs to yaks.app, not to the app that failed. Keep the app and exact
 * status in the platform's key, alongside any normalized explanation. */
let appWorkerResponseFault = (
  app: string | undefined,
  status: string | undefined,
  message: string,
): string | undefined =>
  app && status && /^5\d\d$/.test(status)
    ? `exception:app worker response ${status}:${app}:${normalize(message)}`
    : undefined

// A failure that reached a person's app is the platform's to look at too,
// since yaks.app may have caused it: `yak admin errors` and heal read the
// platform's tracker. Its record there is its own occurrence and bug, never
// the space's: no space or app in `during`, so it groups by fault alone, and
// its release is the platform build, the app's version beside it. Archiving
// it there (the app's own code broke) leaves the owner's record open;
// resolving it (yaks.app fixed it) archives the owner's record, which its
// `scope` and `occurrence` tags name (@yaks/tracker `settle`). Tagged
// `source: app`, the space's tracker writes the one letter. Only a probe's
// space is left out: one whose owners could not be read counts as a person's,
// since the directory failing is when the platform is likeliest at fault. A
// `mistake` is the page's code wrong about its own words, as the store
// refused it (apps.ts `mistaken`): a refusal of the caller's own input, so the
// owner's alone.
//
// A file the browser could not load says only its address, which a fault's
// normalization erases, so every space's broken image would be one bug. Its
// fault names the app instead: each app's missing file is its own bug.
let missedKind = (message: string) =>
  /^failed to load (\w+)\b/.exec(message)?.[1]

let missFault = (
  message: string,
  reached: Record<string, string | undefined>,
) => {
  let tag = missedKind(message)
  return tag
    ? `exception:failed to load ${tag}@${reached.space}/${reached.app}`
    : undefined
}

// Answered 5xx reports likewise have no app frame: `verdict` saw the HTTP
// status, not what ran in the app. Keep that status and app in the mirror key.
export let mirrorFault = (
  message: string,
  reached: Record<string, string | undefined>,
  app?: string,
): string | undefined =>
  appWorkerResponseFault(app, reached.worker_status, message) ??
    missFault(message, reached)

let seenByPlatform = (
  error: Error,
  version: number | null | undefined,
  at: At,
  reached: Record<string, string | undefined>,
  page: Pick<Break, 'mechanism' | 'breadcrumbs'>,
  eid?: string,
) => {
  let place = origin(
    at.worker ?? 'yak',
    at.release,
    at.entrypoint ?? 'browser report',
    at.request,
  )
  return capture(error, {
    ...place,
    ...page,
    eid,
    sink: () => {},
    fault: mirrorFault(error.message, reached, at.app.eid),
    version: version ?? undefined,
    environment: at.environment == 'staging' ? 'staging' : 'production',
    during: { ...place.during, kind: 'exception' },
    tags: { ...place.tags, ...reached, source: 'app' },
  })
}

export type Failure = {
  request: string
  requestId?: string
  // The app command whose run broke, when one did.
  command?: string
  version?: number | null
  message: string
  stack?: string
  // What the page's error was wrapped around (@yaks/tracker/report `Break`),
  // such as what a dropped live connection was waiting on.
  cause?: string
  mechanism?: Break['mechanism']
  breadcrumbs?: Break['breadcrumbs']
  file?: string
  // The browser that sent it, its user agent (@yaks/tracker/report `Break`).
  agent?: string
  dispatch?: DispatchTiming
  workerStatus?: number
  // The app's own write or query refused at its door: never the platform's.
  mistake?: boolean
  // An app worker's deadline is tracked on the app that exceeded it.
  mirror?: false
}

export type ReportAt = {
  space: { eid: string; slug: string }
  app: { eid: string; slug: string }
  request?: Request
  script?: string
  entrypoint?: string
  reportKey?: string
  index?: number
}

type At = ReportAt & {
  worker?: string
  release?: string
  environment?: string
  preview?: Record<string, string>
  previewVersion?: number | null
  account?: string
  viewer?: string
  deliver: Sink
}

/** Keep the app occurrence and, where applicable, its platform copy. */
export let noted = async (broke: Failure, at: At): Promise<void> => {
  // A page quotes the addresses it asked, its page token with them. Capture
  // keeps it out of the record; this keeps it out of the fix filed below too.
  broke = {
    ...broke,
    request: redacted(broke.request),
    message: redacted(broke.message),
    stack: broke.stack && redacted(broke.stack),
    cause: broke.cause && redacted(broke.cause),
    file: broke.file && redacted(broke.file),
    breadcrumbs: broke.breadcrumbs?.map((c) => ({
      ...c,
      message: redacted(c.message),
    })),
  }
  let { account, viewer } = at
  let error = Object.assign(
    Error(broke.message, broke.cause ? { cause: broke.cause } : undefined),
    { stack: broke.stack || '' },
  )
  let place = origin(
    at.script ?? `${at.space.slug}/${at.app.slug}`,
    broke.version == null ? undefined : String(broke.version),
    at.entrypoint ?? 'browser report',
    at.request,
  )
  let reached = {
    space: at.space.slug,
    app: at.app.slug,
    request: broke.request,
    request_id: broke.requestId,
    ...broke.workerStatus != null
      ? { worker_status: String(broke.workerStatus) }
      : {},
    ...(broke.dispatch
      ? {
        dispatch_id: broke.dispatch.id,
        dispatch_caller: broke.dispatch.caller,
        dispatch_timing: JSON.stringify({
          stage: broke.dispatch.stage,
          started: broke.dispatch.started,
          elapsed: broke.dispatch.elapsed,
          attempts: broke.dispatch.attempts,
        }),
        kernel_version: at.release,
      }
      : {}),
    ...broke.command ? { command: broke.command } : {},
    ...at.preview,
    ...broke.file && missedKind(broke.message) ? { file: broke.file } : {},
    ...broke.agent ? { agent: broke.agent } : {},
    ...account ? { account } : {},
    ...viewer ? { user_id: viewer } : {},
  }
  let page = { mechanism: broke.mechanism, breadcrumbs: broke.breadcrumbs }
  let eid = at.reportKey
    ? reportId(at.app.eid, at.reportKey, at.index)
    : undefined
  let owned = capture(error, {
    ...place,
    ...page,
    eid,
    commit: undefined,
    sink: () => {},
    version: broke.version ?? at.previewVersion ?? undefined,
    during: {
      ...place.during,
      space: at.space.eid,
      app: at.app.eid,
      kind: 'exception',
    },
    tags: { ...place.tags, ...reached },
  })
  if (account != 'test' && !broke.mistake && broke.mirror !== false) {
    let copy = seenByPlatform(
      error,
      broke.version,
      at,
      { ...reached, scope: at.space.eid, occurrence: owned[0].entity.eid },
      page,
      eid && derivedEid(`platform copy of ${eid}`),
    )
    let report = owned[0].error as Comp
    report.tags = {
      ...report.tags as object,
      mirror: bugEid('', faultOf(copy[0])),
    }
    await at.deliver(owned)
    await at.deliver(copy)
  } else await at.deliver(owned)
}
