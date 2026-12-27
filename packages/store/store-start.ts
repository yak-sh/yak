/** Restores the alarm and outstanding runs after a store opens. */
import { earliest } from '@yaks/durable-object/alarm'
import { apart } from '@yaks/workerd/hops'

type Starting = {
  open: (request?: Request) => Promise<void>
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

/** Opens a store, and once its file is settled recovers what an earlier
 * incarnation left owed. */
export type StoreStart = {
  open: (request?: Request) => Promise<void>
  /** Recovers the alarm and outstanding runs behind the answer, once an
   * incarnation. Called after a rewind settles: a settlement that failed
   * recovers nothing, and the request whose settlement succeeds does. */
  recover: () => void
}

export let storeStart = (host: Starting): StoreStart => {
  let recovered = false
  // An earlier incarnation may have spent the alarm. Recover it, including
  // maintenance when the store has no wake or effect due.
  let recovery = async () => {
    await host.after()
    try {
      await alarm(host)
    } catch (error) {
      host.report(error, 'owed alarm')
    }
    try {
      await host.resume()
    } catch (error) {
      host.report(error, 'owed runs')
    }
  }
  return {
    open: host.open,
    recover: () => {
      if (recovered || !host.ready()) return
      recovered = true
      host.keep(apart(recovery))
    },
  }
}
