import { resolvers } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { restoreSockets } from './restore-sockets.ts'
import type { Sockets } from './sockets.ts'

let socket = (wakes: boolean[]): Sockets => ({
  accept: () => new Response(),
  message: () => {},
  close: () => {},
  wake: (defer = false) => void wakes.push(defer),
})

test('a wake attaches inherited watches before refreshing static subscriptions', async () => {
  let watches: boolean[] = []
  let live = socket(watches)
  let current = live
  let draft = resolvers<void>(), yielded = resolvers<void>()
  let held: Promise<void>[] = []
  let host = {
    dormant: () => false,
    current: () => current,
    visits: { draft: draft.promise as Promise<void> | null },
    yielded: () => yielded.promise,
    apart: <T>(run: () => T) => run(),
    keep: (work: Promise<void>) => held.push(work),
    report: (error: unknown) => {
      throw error
    },
  }
  restoreSockets(live, true, host)
  equal(watches, [true])
  // The draft replaced the serving graph before the deferred pass.
  current = socket([])
  yielded.resolve()
  host.visits.draft = null
  draft.resolve()
  await Promise.all(held)
  equal(watches, [true])
})
