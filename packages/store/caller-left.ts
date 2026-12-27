// A graph request whose caller gave up on it at its deadline (./door.ts
// `left`): what this object was still waiting on and had waited on, and how
// late the request arrived. Beside the door's own timeout, which knows none
// of this, it says whether the store's work held the request or the request
// reached a store that was not running. A timeout with no such report never
// ran here. A caller that left sooner was stopped or reset, not kept waiting:
// live, two reads a caller sent at one instant reached their stores 5 s late
// and were held 200 ms before it left (bug 9e9b3e3e, 2026-12-06 20:47 UTC).
import { mending } from '@yaks/durable-object/directory-protocol'
import { lateness } from '@yaks/durable-object/held'
import { bound, defect } from '@yaks/workerd/defects'
import { STORE_TIMEOUT } from '@yaks/workerd/defects-runtime'
import { standing, tagged } from '@yaks/workerd/waits'
import { left, SENT, STORE_WAKE_TIMEOUT, WAKE } from './door.ts'

/** What a store lends the report of a caller that left. */
export type CallerLeftHost = {
  /** whether this store is the directory */
  directory: () => boolean
  now: () => number
  /** when this incarnation began */
  born: () => number
}

/** Watches for a request's caller giving up at its deadline and reports what
 * the store was waiting on. Answers what ends the watch, or nothing for a
 * request that is not watched. */
export let callerLeft =
  (host: CallerLeftHost) => (request: Request): (() => void) | undefined => {
    let url = new URL(request.url), path = url.pathname
    let store = request.headers.get('x-store')
    let wake = path == WAKE && request.headers.get('x-yak-kernel') == '1'
    if (!store || (path != '/query' && path != '/apply' && !wake)) return
    if (host.directory() && mending(request, url)) return
    let stands = standing()
    // How much of the wait to arrive was before this incarnation began: the
    // runtime making the object, not work queued in it. Live, a township read
    // arrived 9,205 ms late with nothing logged by the object meanwhile, and
    // nothing said which (bug 9e9b3e3e, 2026-12-16 13:06 UTC).
    let { unborn } = lateness(
      Number(request.headers.get(SENT) ?? NaN),
      host.born(),
      host.now(),
    )
    return left(
      request,
      () => host.now(),
      bound((arrived, held) => {
        let { waits, waited } = stands()
        defect(
          Error(
            wake
              ? 'The Store had not answered a wake when its caller left'
              : 'The Store had not answered a graph request when its caller left',
          ),
          {
            request: `store ${path}`,
            store,
            arrived_ms: arrived == null ? 'unknown' : String(arrived),
            before_start_ms: unborn ? String(unborn) : undefined,
            held_ms: String(held),
            waiting: tagged(waits, 'nothing'),
            waited: tagged(waited, 'none'),
          },
          { fault: wake ? STORE_WAKE_TIMEOUT : STORE_TIMEOUT },
        )
      }),
    )
  }
