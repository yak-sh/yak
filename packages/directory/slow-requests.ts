// A directory request this object held a second or more: what it waited
// on, how late it arrived, and what this object ran meanwhile
// (@yaks/durable-object/held). Lateness from before this incarnation began is the
// runtime's, starting it. A request that arrives late waited behind other
// work, which only the work itself can name, since the object's clock stands
// still while it computes. It is this object's stall only when the object
// took nothing else on for a second of that wait (`quiet`), as a busy
// object cannot, and one piece of work read enough rows in that quiet to
// fill it (`filled`). An idle object takes nothing on either, and a piece of
// work that awaited across the quiet, like an alarm firing wakes, read its
// rows outside it. Live, a `GET /reads` of 10,775 rows took 70 ms of a quiet
// of 1,402, while the Builder whose request came late computed for 1,366
// (bug 73244693, 2026-12-25 12:47 UTC).
// Otherwise the time was spent before the request reached this object: a
// caller's clock stands still too, so its send stamp is as late as the
// compute it did before sending. Live, stores' and Builders' requests
// arrived a second late while the kernel's, taken between them, arrived on
// time. The time a request spent on the serving copy's fence, its own
// writes' and the turns' it waited behind, is the copy's, not this object's
// hold: the copy's `begin` is one row of SQL, so that time is the runtime's,
// starting the copy's object as it does after the kernel deploys, or moving
// it. Live, a write waited 1,259 ms on a fence the copy ran in 88 (bug
// 73244693, 2026-12-06 04:38 UTC). The storage's confirmation that a
// committed write is durable (`apply_confirm_wait`) is the runtime's too:
// the object is free meanwhile, and work it takes on then is said by the
// requests that work delays. Live, after a deploy, writes waited 1.1-1.9 s
// on confirmations while the object read from 60 rows to 24,000, about
// 300 ms of work at most (bug 73244693, 2026-12-06 23:14-23:15 UTC). So is
// the serving copy's confirmation that it holds the revision answered, the
// repair a directory just started sends it before answering: the copy's
// round trips, the object free meanwhile. Live, right after a deploy, a
// `POST /eids` waited 1,000 ms on that repair (`copy_wait`) while the
// object ran its alarm's 1,272 rows in no measurable time, and reads held
// exactly LOWERED, the repair's limit (bug 73244693, 2026-12-15 17:22-17:58
// and 2026-12-16 05:54 UTC). A copy that does not confirm in time is filed
// on its own, as the directory serving fence. So is the bucket's word on
// whether a restore is owed, which every start asks (the store's start): live,
// the reads behind a start after a restore waited 1,137 and 1,061 ms on two
// bucket reads (bug 73244693, 2026-12-25 21:48-21:49 UTC). A bucket that
// never answers is filed as `read directory restore`. So is the time a
// write's turn stood free, held by nobody, while the storage confirmed the
// write before it: the next writer takes its turn on its own 10 ms timer, and
// that timer did not fire until the confirmation came. Live, two writes waited
// 2,274 ms so on a confirmation of 2,258 (bug 73244693, 2026-12-30 18:00 UTC).
// It stays the object's where the rows it read meanwhile could fill it, since
// its own compute holds a timer and a confirmation alike. A copy that never
// answers leaves the write's caller without one, which @yaks/store/caller-left reports.
// One report a few seconds: the requests queued behind one stall all say the
// same thing.
import { mending } from '@yaks/durable-object/directory-protocol'
import {
  filled,
  type Lately,
  lateness,
  type Ran,
} from '@yaks/durable-object/held'
import type { beside } from '@yaks/durable-object/object'
import { SENT } from '@yaks/store/door'
import type { FenceWaits } from '@yaks/store/fencing'
import { defect } from '@yaks/workerd/defects'
import { DIRECTORY_STALL } from '@yaks/workerd/defects-runtime'
import { standing, tagged } from '@yaks/workerd/waits'

/** How long a directory request is held before it is a stall worth saying. */
export let SLOW = 1_000
let SLOW_TOLD = 5_000
let FREE_WINDOWS = 5
let BESIDE = 5

/** What the directory's store lends the report of a request it held. */
export type SlowRequestsHost = {
  /** whether this store is the directory */
  directory: () => boolean
  now: () => number
  /** when this incarnation began */
  born: () => number
  /** the work running now */
  doing: () => Ran | undefined
  /** what the object ran lately */
  lately: Lately
  /** the time a piece of work spent on the serving copy's fence */
  fenceWaits: (doing: Ran) => FenceWaits | undefined
  /** the time it spent waiting for confirmations, in milliseconds */
  confirmed: (doing: Ran) => number | undefined
  /** how long of a window the storage was confirming any write */
  syncedIn: (from: number, to: number) => number
  /** what the isolate's other objects ran in a window, the heaviest first */
  beside: (from: number, to: number) => ReturnType<typeof beside>
}

/** Watches one directory request and reports it, once answered, if this object
 * held it for {@link SLOW} or more. Answers what to call then. */
export let slowRequests = (
  host: SlowRequestsHost,
): (request: Request) => (() => void) | undefined => {
  let said = -Infinity, saidFence = false
  return (request) => {
    if (!host.directory()) return
    let received = host.now()
    // Sent before this incarnation began, a request waited first on the
    // runtime making it: a deploy's restart, or the reset after a storage
    // error, which live came after an immediate update and made the
    // directory start twice (bug 73244693, 2026-12-08 12:18 and 20:20 UTC).
    let { arrived, unborn, late } = lateness(
      Number(request.headers.get(SENT) ?? NaN),
      host.born(),
      received,
    )
    let stands = standing()
    return () => {
      let now = host.now()
      let doing = host.doing()
      let waits = doing && host.fenceWaits(doing)
      let copied = waits?.spent('copy begin') ?? 0
      let confirmed = (doing && host.confirmed(doing)) ?? 0
      let from = received - late
      let ran = host.lately.during(from, now, doing)
      let free = waits?.free() ?? []
      let over = (count: (from: number, to: number) => number) =>
        free.reduce((sum, { from, to }) => sum + count(from, to), 0)
      let confirming = over(host.syncedIn)
      let synced = filled(confirming, ran.rows) ? 0 : confirming
      let held = now - received - copied - confirmed - synced
      if (late + held < SLOW) return
      let url = new URL(request.url), path = url.pathname
      // Both repair doors are called by a fill after the reader was answered.
      // Failures of the repair itself are reported by `mend`.
      if (mending(request, url)) return
      let fence = (waits?.total() ?? 0) >= SLOW
      // A slow holder can answer and report before its waiter. Keep the
      // waiter that can tell what held the turn even within that window.
      if (now - said < SLOW_TOLD && (!fence || saidFence)) {
        return
      }
      let quiet = host.lately.quiet(from, received, doing)
      let busy = host.lately.busiest(received - quiet, received, doing)
      // Held while this object ran nothing else and no write's turn stood
      // before it, a request waited on its own calls out and on the
      // storage's confirming its writes: the runtime's time. Live, a tool's
      // writes were confirmed a second late while the directory was idle
      // (bug 73244693, 2026-12-08 02:15 UTC).
      let holding = held >= SLOW && (fence || ran.named.length > 0)
      if (!holding && (quiet < SLOW || !filled(quiet, busy))) return
      said = now
      saidFence = fence
      let blockers = waits?.longest()
      // Totals can put a busy stretch and a quiet confirmation side by side,
      // making them look simultaneous. Absolute times join each long stretch
      // to the runtime's lag and storage spans without exposing query values.
      let windows = free.toSorted((a, b) => (b.to - b.from) - (a.to - a.from))
        .slice(0, FREE_WINDOWS).map(({ from, to }) => ({
          from,
          to,
          ms: to - from,
          rows: host.lately.rows(from, to),
          confirming: host.syncedIn(from, to),
        }))
      // Another object of the isolate computing holds this one's timers and
      // requests too, and none of this object's own records say so.
      let [longest = { from, to: now }] = windows
      let others = host.beside(longest.from, longest.to)
      defect(
        Error(`The directory held a request ${late + held} ms`),
        {
          request: `directory ${request.method} ${path}`,
          tool: path == '/call' && request.method == 'POST'
            ? doing?.about
            : undefined,
          arrived_ms: String(arrived),
          before_start_ms: unborn ? String(unborn) : undefined,
          quiet_ms: String(quiet),
          quiet_rows: String(busy),
          held_ms: String(held),
          copy_ms: String(copied),
          sync_ms: String(synced),
          // What a free turn stood through, whichever way it was counted:
          // its length, how much of it the storage was confirming, and the
          // rows read in it. Free with neither, no timer ran in the object.
          free_ms: String(over((from, to) => to - from)),
          free_confirming_ms: String(confirming),
          free_rows: String(over(host.lately.rows)),
          free_windows: windows.length ? JSON.stringify(windows) : undefined,
          beside: others.length
            ? JSON.stringify(others.slice(0, BESIDE))
            : 'nothing',
          waited: tagged(stands().waited.filter((w) => w.ms > 0), 'none'),
          fence_blockers: blockers?.length
            ? JSON.stringify(blockers)
            : undefined,
          ran_rows: String(ran.rows),
          ran: ran.named.join('; ') || 'nothing',
          statement: ran.statement,
        },
        { fault: DIRECTORY_STALL },
      )
    }
  }
}
