/** Restores the alarm and outstanding runs after a store opens. */
import { earliest } from '@yaks/durable-object/alarm'
import { Closed } from '@yaks/durable-object/rewind'
import { apart } from '@yaks/workerd/hops'

type Starting = {
  open: () => Promise<void>
  ready: () => boolean
  after: () => Promise<void>
  settled: () => Promise<void>
  maintenance: (run: () => Promise<void>) => Promise<void>
  arm: (at: number | null) => Promise<void>
  due: () => Promise<number | null>
  analyze: () => boolean
  clear: () => boolean
  soon: () => number
  resume: () => Promise<void>
  keep: (work: Promise<void>) => void
  report: (error: unknown, request: string) => void
}

let alarm = (host: Starting): Promise<void> =>
  host.maintenance(async () =>
    host.arm(earliest(
      await host.due(),
      host.analyze() ? host.soon() : null,
      host.clear() ? host.soon() : null,
    ))
  )

export let startStore = async (host: Starting): Promise<void> => {
  await host.open()
  if (!host.ready()) return
  // An earlier incarnation may have spent the alarm. Recover it behind the
  // answer, including maintenance when the store has no wake or effect due.
  host.keep(
    host.after().then(async () => {
      // A rewind settles and renews its alarm before ordinary recovery judges
      // it lost. Do not ring workers from a file still closed for reconciliation.
      try {
        await host.settled()
      } catch (error) {
        if (!(error instanceof Closed)) {
          host.report(error, 'settle before alarm')
        }
        return
      }
      try {
        await alarm(host)
      } catch (error) {
        host.report(error, 'owed alarm')
      }
      await apart(host.resume).catch((error) => host.report(error, 'owed runs'))
    }),
  )
}
