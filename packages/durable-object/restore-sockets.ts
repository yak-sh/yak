/** Reattaches inherited sockets while leaving static reads off the wake path. */
import { isPromise } from '@yaks/fp'
import type { Sockets } from './sockets.ts'

type Restoring = {
  dormant: () => boolean
  current: () => Sockets
  visits: { readonly draft: Promise<void> | null }
  yielded: () => Promise<void>
  apart: <T>(run: () => T) => T
  keep: (work: Promise<void>) => void
  report: (error: unknown) => void
}

export let restoreSockets = (
  live: Sockets,
  defer: boolean,
  host: Restoring,
): void | Promise<void> => {
  let restored = host.dormant() ? undefined : host.apart(() => live.wake(defer))
  if (!host.dormant() && (isPromise(restored) || defer)) {
    host.keep(
      host.apart(async () => {
        await restored
        if (!defer) return
        await host.yielded()
        while (host.visits.draft) await host.visits.draft
        if (live == host.current()) await live.wake()
      }).catch(host.report),
    )
  }
  return restored
}
