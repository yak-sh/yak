// The clock: the module a server imports at `@yaks/wake/service` to run this
// package's background loop for as long as the server is up. Without it the
// graph still knows perfectly well what is due and nothing ever asks — the
// wakes sit there, and no process writes `fired`.
//
// It is a long-running loop rather than an effect because nothing is committed
// when an instant arrives. A wake becomes due through the passage of time,
// which no write reports, so only running code can notice.
//
// `loop` (./deno.ts) sleeps until the next due instant rather than polling at a
// fixed rate, so an idle graph costs one timer, and a wake written a second
// from now is not made to wait out the cap.
//
// A subscription has no instant to sleep until: it is owed a look once what it
// reads is written. So the service hears each commit, this process's and the
// others' (`host.feed`), and a beat later stirs the watches whose rows changed.
// A host with no feed asks at each pass instead.

import { composed, type Graph } from '@yaks/graph'
import type { News } from '@yaks/graph/storage'
import { loop } from './deno.ts'
import type { Ticked } from './tick.ts'
import { moved, SOON, stir } from './watch.ts'

/** The commits other processes make to the same store, as a host hears them
 * (@yaks/host `Host.feed`). */
export type Feed = (each: (news: News) => void) => () => void

/** What a config file can set for this plugin. */
export type Options = {
  /** the longest this may sleep, in milliseconds (default one minute) — also
   * how soon a wake whose transaction was rejected is retried */
  cap?: number
}

/** Fire what is due, for as long as the server is up. */
export let service = (
  host: { graph: Graph; feed?: Feed },
  options: Options = {},
  signal?: AbortSignal,
): Promise<void> => {
  let { graph } = host
  let look = async () => {
    try {
      let which = await moved(graph)
      if (!which.size) return false
      await stir(graph, Date.now(), {
        soon: 0,
        which: (b) => which.has(b.entity.eid),
      })
      return true
    } catch (error) {
      console.error('subscriptions not looked at —', error)
      return false
    }
  }
  return loop(graph, {
    signal,
    ...options.cap ? { cap: options.cap } : {},
    listen: (nudge) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let stopped = false
      let hear = () => {
        if (stopped) return
        timer ??= setTimeout(async () => {
          timer = undefined
          if (await look()) nudge()
        }, SOON)
      }
      graph.use({
        name: '@yaks/wake/subscriptions',
        hooks: {
          effect: (bundles) => {
            // A firing's own write is no news to a watch.
            if (composed(bundles).some((b) => !b.wake)) hear()
            return bundles
          },
        },
      })
      let deaf = host.feed?.(hear)
      return () => {
        stopped = true
        clearTimeout(timer)
        deaf?.()
      }
    },
    // A wake whose own transaction was rejected is the one thing here worth
    // logging: it stays due, so a server that never reports it loops in
    // silence.
    onTick: async ({ refused }: Ticked) => {
      for (let { wake, error } of refused) {
        console.error('wake refused —', wake.entity?.eid, error)
      }
      if (!host.feed) await look()
    },
  })
}
