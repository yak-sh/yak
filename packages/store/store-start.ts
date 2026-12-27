/** Restores the alarm and outstanding runs after a store opens. */
import { earliest } from '@yaks/durable-object/alarm'
import { apart } from '@yaks/workerd/hops'

type Starting = {
  open: () => Promise<void>
  ready: () => boolean
  after: () => Promise<void>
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
  let owed = host.after().then(() => alarm(host)).catch((error) =>
    host.report(error, 'owed alarm')
  )
  host.keep(owed)
  host.keep(
    owed.then(() => apart(host.resume)).catch((error) =>
      host.report(error, 'owed runs')
    ),
  )
}
