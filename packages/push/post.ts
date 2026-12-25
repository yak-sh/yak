// One request to a push service, over @yaks/outside: its operation says
// whether it may be asked again, and the host's observer hears how the
// service fared.
import {
  AttemptFailure,
  call,
  CallFailed,
  type Operation,
  type Options,
} from '@yaks/outside'
import { retryAfter, unconnected } from '@yaks/outside/http'
import { Unpushed } from './unpushed.ts'

/** What a push goes out through, `fetch` by default. */
export type Send = (request: Request) => Promise<Response>
/** Who hears how the push services fare, and the clock a wait runs on. */
export type Watch = Pick<Options, 'observe' | 'clock'>

/** What the service said once it took the request, or its refusal where
 * asking again would not help. An outage, a rate limit or a connection never
 * made throws {@link Unpushed} with `retry`; a request that ended with no
 * answer may have been taken, so its `Unpushed` has none. */
export let posted = async (
  operation: Operation,
  request: () => Request,
  send: Send = (r) => fetch(r),
  watch: Watch = {},
): Promise<string | Unpushed> => {
  try {
    return await call(
      { attemptTimeout: 30_000, transient: () => true, ...operation },
      async (signal) => {
        let response = await send(new Request(request(), { signal }))
        let said = await response.text().catch(() => '')
        if (response.ok) return said
        let refused = new Unpushed(
          response.status,
          said.slice(0, 200),
          retryAfter(response.headers),
        )
        if (refused.retry) {
          throw new AttemptFailure({ error: refused, response: response })
        }
        return refused
      },
      watch,
    )
  } catch (error) {
    if (!(error instanceof CallFailed)) throw error
    let { raw, counted } = error
    let failed = raw instanceof Unpushed ? raw : Object.assign(
      new Unpushed(0, raw instanceof Error ? raw.message : String(raw)),
      unconnected(raw) ? { retry: { after: 1000 } } : {},
    )
    throw Object.assign(failed, { counted })
  }
}
