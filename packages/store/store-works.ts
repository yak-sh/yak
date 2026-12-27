/** The order in which a store's alarm works its recorded obligations. */
import type { Work } from '@yaks/durable-object/alarm'
import { Closed } from '@yaks/durable-object/rewind'
import { expired, type Expiry } from './store-expiry.ts'

type Storage = Parameters<typeof expired>[0] & {
  get?<T>(key: string): Promise<T | undefined>
}

type WorkHost = {
  storage: () => Storage
  now: () => number
  retry: number
  awake: () => boolean | Promise<boolean>
  moving: () => boolean
  dormant: () => boolean
  refused: () => boolean
  start: () => Promise<void>
  enter: (exclusive: boolean) => Promise<() => void>
  sleep: () => Promise<void>
  expired: () => void
  waiting: () => unknown
  retrying: () => boolean
  replay: () => Promise<unknown>
  directory: () => boolean
  keepsEids: () => boolean
  work: Record<
    | 'deploy'
    | 'workers'
    | 'wakes'
    | 'direct'
    | 'eidFilter'
    | 'moves'
    | 'credentialDrafts'
    | 'statistics'
    | 'versions',
    Work
  >
}

let expiry = (host: WorkHost): Work => async () => {
  let receipt = await host.storage().get<Expiry>?.('expires')
  if (!receipt) return null
  if (receipt.at > host.now()) return receipt.at
  await host.sleep()
  let leave = await host.enter(true)
  try {
    await expired(host.storage(), receipt)
    host.expired()
    return null
  } finally {
    leave()
  }
}

let replay = (host: WorkHost): Work => async () => {
  let kept = host.waiting()
  if (host.refused()) {
    return kept || host.retrying() ? host.now() + host.retry : null
  }
  if (kept) await host.replay()
  return null
}

let admitted =
  (host: WorkHost, run: Work, may: () => boolean): Work => async (until) => {
    if (!await host.awake() && !host.moving()) return null
    try {
      await host.start()
    } catch (error) {
      // Put back and not yet reconciled: the work is still owed, later.
      if (error instanceof Closed) return host.now() + host.retry
      throw error
    }
    if (!may()) return null
    let leave = await host.enter(false)
    try {
      return await run(until)
    } finally {
      leave()
    }
  }

export let storeWorks = (host: WorkHost): Record<string, Work> => {
  let { work } = host
  let serving = () => !host.dormant() && !host.refused()
  let own = (run: Work, may = serving) => admitted(host, run, may)
  return {
    // Expiry takes precedence so every subsequent job finds the store dormant.
    expiry: expiry(host),
    // Replay after restart does not depend on anyone opening the store again.
    replay: own(replay(host), () => !host.dormant()),
    deploy: own(work.deploy),
    workers: own(work.workers),
    wakes: own(work.wakes),
    direct: own(work.direct, () => host.directory() && serving()),
    eidFilter: own(work.eidFilter, () => host.keepsEids() && !host.refused()),
    // A dormant store opens only after the mover has let it in.
    moves: own(work.moves, () => true),
    credentialDrafts: own(work.credentialDrafts),
    statistics: own(work.statistics),
    versions: own(work.versions),
  }
}
