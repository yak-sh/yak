// A store object's request traces (@yaks/timing/traced): whose they are, how
// they leave the object, and what a requested one on the directory says in the
// host's log.
import { profile } from '@yaks/durable-object'
import { type RequestTraces, requestTraces } from '@yaks/timing/traced'
import type { TraceRow } from '@yaks/timing'
import { defect } from '@yaks/workerd/defects'

/** What a store object lends its traces. */
export type StoreTracesHost = {
  /** where the store counts each statement it drains */
  owner: object
  /** the package the root span names */
  package: string
  now: () => number
  /** tracing off: every request just runs */
  off: boolean
  /** where finished traces go, if anywhere */
  queue: () => { send: (rows: TraceRow[]) => Promise<unknown> } | undefined
  /** runs work behind the answer */
  behind: (work: () => Promise<void>) => void
  name: () => string | null
  /** what the store was told of itself, once it has started */
  remembered: (key: 'space' | 'app') => string | null
  directory: () => boolean
}

// A requested directory trace that read fewer rows says nothing in the log.
let LOGGED = 10_000

export let storeTraces = (host: StoreTracesHost): RequestTraces =>
  requestTraces({
    owner: host.owner,
    package: host.package,
    now: host.now,
    off: host.off,
    deliver: host.queue() && ((rows) => {
      let queue = host.queue()!, store = host.name()
      // A trace is already complete. Queue latency must not hold the response
      // it describes. Deliver the whole capture in one send.
      host.behind(async () => {
        try {
          await queue.send(rows)
        } catch (error) {
          defect(error, { request: 'trace delivery', store })
        }
      })
    }),
    // HTTP already carries vouched scope. Alarms and sockets can use metadata
    // planted by a deploy, but only selected work pays for that lookup.
    scope: (request) => ({
      space: request?.headers.get('x-yak-space') ?? host.remembered('space'),
      app: request?.headers.get('x-yak-app') ?? host.remembered('app'),
    }),
    // The directory has no app scope for a tracker trace. The operator who
    // asked for this capture can still see the statement costs in its log.
    requested: (name, spans, rowsRead) => {
      if (!host.directory() || rowsRead < LOGGED) return
      let costs = profile(({ total, statements }) =>
        console.log(
          'yak directory request rows',
          name,
          JSON.stringify({ total, statements }),
        )
      )
      for (let span of spans) {
        if (span.kind != 'sql' || span.stage != 'end') continue
        costs.observe({
          shape: span.name,
          rowsRead: span.counts?.rowsRead ?? 0,
          rowsWritten: span.counts?.rowsWritten ?? 0,
        })
      }
      costs.flush()
    },
  })
