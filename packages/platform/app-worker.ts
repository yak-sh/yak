import { normalize } from '@yaks/tracker/report'

/** Wall-clock limits for calls to app workers, in milliseconds. */
export let workerWaits: Record<
  'router' | 'page' | 'service' | 'command',
  number
> = {
  router: 1_000,
  page: 10_000,
  service: 5_000,
  command: 20_000,
}

/** What one call to an app worker may spend: CPU in milliseconds, for an
 * ordinary request and for a declared command's one bounded step, and the
 * subrequests either may make. */
export let workerLimits = { request: 50, command: 5_000, subRequests: 50 }

/** The limits an app's script is uploaded with. A call can lower its
 * script's limit but never raise it, so the script allows the most any call
 * grants and every call names its own (dispatch.ts `script`). */
export let uploadLimits = {
  cpu_ms: workerLimits.command,
  subrequests: workerLimits.subRequests,
}

export type DispatchTiming = {
  id: string
  caller: 'gateway' | 'site' | 'preview' | 'router' | 'service' | 'command'
  stage: 'identity' | 'grants' | 'dispatch' | 'response'
  started: number
  elapsed: number
  attempts: { sent: number; headers?: number }[]
}

/** An HTTP failure the app answered has no app stack. Its reporting frame
 * belongs to yaks.app, not to the app that failed. Keep the app and exact
 * status in the platform's key, alongside any normalized explanation. */
export let appWorkerResponseFault = (
  app: string | undefined,
  status: string | undefined,
  message: string,
): string | undefined =>
  app && status && /^5\d\d$/.test(status)
    ? `exception:app worker response ${status}:${app}:${normalize(message)}`
    : undefined

export class AppWorkerTimeout extends Error {
  dispatch?: DispatchTiming

  constructor(ms: number) {
    super(
      `The app worker did not answer in ${Math.round(ms / 100) / 10} seconds.`,
    )
    this.name = 'AppWorkerTimeout'
  }

  response(json = false): Response {
    let init = { status: 504, headers: { 'cache-control': 'no-store' } }
    return json
      ? Response.json(
        { error: { code: 'timeout', message: this.message } },
        init,
      )
      : new Response(this.message, init)
  }
}

/** The header an app's wrapper answers with when its page's wait is nearly
 * over and a call the app made into the platform is why it has not answered
 * (dispatch.ts `shim`): the call and the ms it waited, as JSON. */
export let STALLED = 'x-yak-stalled'

/** A page that ran out of time waiting on the platform's own hop, not on the
 * app: filed as the platform's failure with the call it waited on. */
export class PlatformCallStall extends Error {
  constructor(readonly call: string, readonly waited: number) {
    super(
      `A call the app worker made into the platform had not answered after ` +
        `${Math.round(waited / 100) / 10} seconds.`,
    )
    this.name = 'PlatformCallStall'
  }

  response(): Response {
    return new Response(this.message, {
      status: 504,
      headers: { 'cache-control': 'no-store' },
    })
  }
}

/// stalledBy(new Response(null, { headers: { 'x-yak-stalled': '{"call":"GET /a/x","waited":9000}' } }))?.call -> 'GET /a/x'
/// stalledBy(new Response(null)) -> null
/** The stall an app's wrapper answered with ({@link STALLED}), or null. */
export let stalledBy = (res: Response): PlatformCallStall | null => {
  let said = res.headers.get(STALLED)
  if (!said) return null
  try {
    let { call, waited } = JSON.parse(said)
    if (typeof call == 'string' && typeof waited == 'number') {
      return new PlatformCallStall(call, waited)
    }
  } catch {
    // Not the wrapper's: an app's own header is no stall of ours.
  }
  return null
}
