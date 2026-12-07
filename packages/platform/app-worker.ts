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
