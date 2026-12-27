// A store's deployment pass: the rows a release ships and the start-up runs it
// owes, made once a release, or once a Worker version for a platform store.
// Loading an incarnation derives no work, sweeps no history and inspects no
// owed targets. What the pass leaves, rows a rule still owes and planner
// statistics, is the alarm's, never the request's that ran it. The host lends
// its graph, its slots, its effects and its alarm.
import type { Bundle, Graph } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import { stopped } from '@yaks/workerd/defects'
import { owedLenses } from './lens-install.ts'

type At = number | null

/** What a store lends its deployment pass. */
export type StoreDeploymentHost = {
  /** whether this is an app's store, not one of the platform's own */
  app: () => boolean
  /** the Worker version the object runs under */
  version: () => string | null
  read: (key: 'deployed' | 'descriptions' | 'release') => string | null
  write: (key: 'deployed', value: string) => void
  /** runs work as the kernel's own maintenance */
  maintenance: <T>(run: () => T) => T
  /** runs work free of the store's ceiling: the rows are the release's */
  free: <T>(run: () => T) => T
  graph: () => Graph
  /** the lenses the app's own words declare */
  lenses: () => VocabDoc | null
  /** writes the pass's rows as the kernel's own */
  plant: (rows: Bundle[]) => Bundle[] | Promise<Bundle[]>
  /** commits the start-up runs its effects owe */
  startup: () => Promise<unknown>
  /** stands up the app's command identities */
  commands: () => Promise<unknown>
  /** told once the start-up runs are owed, when its workers may be rung */
  ready: () => void
  /** rings the workers; answers when their next run is due */
  ring: () => Promise<At>
  arm: (at: At, why?: string) => Promise<unknown>
  /** a moment from now: the wake that armed it answers first */
  soon: () => number
  /** whether a rule of the mover still owes rows */
  moves: () => boolean
  /** whether credential drafts are still to be moved */
  drafts: () => boolean
  /** analyzes up to this many tables; answers how many stay owed */
  analyze: (tables: number) => number
  yielded: () => Promise<void>
  report: (error: unknown, request: string) => void
}

export type StoreDeployment = {
  /** whether a pass has ever run here */
  once: () => boolean
  /** runs the pass, and arms the alarm for what it leaves */
  pass: () => Promise<void>
  /** arms the alarm for a pass a platform store owes, once an incarnation */
  arm: () => Promise<void>
  /** the alarm's: runs the pass where one is owed */
  work: () => Promise<null>
  /** the alarm's: planner statistics, and when the next are due */
  statistics: () => Promise<At>
}

/** The most tables one alarm analyzes. The object yields between them, so this
 * bounds the alarm, not a request's wait; a deploy owes a few, and only growth
 * or a store's first statistics owe every table holding rows. */
let ANALYSES = 50

/** The deployment pass of one incarnation of a store. */
export let storeDeployment = (host: StoreDeploymentHost): StoreDeployment => {
  // The version this incarnation armed the alarm for.
  let armed: string | null = null
  // Whether statistics are owed: read once an incarnation, then known.
  let unanalyzed: boolean | null = null

  // Owed by a platform store once a version, and never by an eviction under
  // the same one.
  let owed = () => {
    let version = host.version()
    return !host.app() && !!version && host.read('deployed') != version
  }

  let install = async () => {
    // The binding has already fitted the schema and its embedding triggers.
    // The pass supplies the rows and queues work over that schema.
    unanalyzed = null
    // The pass's own rows are the release's; the start-up work it queues
    // below writes the app's data, and is charged.
    if (host.app()) {
      await host.free(async () => {
        let rows = await owedLenses(host.graph(), host.lenses())
        if (rows.length) await host.plant(rows)
      })
    }
    // Its start-up runs are owed here and rung for as they commit.
    await host.startup()
    // Recovery drains recorded call_ready/call_woken effects, not a second
    // derivation over all calls.
    if (host.app()) await host.commands()
    host.ready()
    await host.arm(await host.ring(), 'effects')
    host.write(
      'deployed',
      (host.app() ? null : host.version()) ?? host.read('release') ?? '0',
    )
  }

  return {
    // A store from before `deployed` was kept says so with the descriptions
    // it wrote.
    once: () => !!(host.read('deployed') ?? host.read('descriptions')),
    pass: async () => {
      await host.maintenance(install)
      if (host.moves()) await host.arm(host.soon(), 'mover')
      if (host.drafts()) await host.arm(host.soon())
      if (host.analyze(0)) await host.arm(host.soon(), 'statistics')
    },
    // A platform store's deploy is every commit on main, and the request that
    // first finds one is somebody's: it arms the alarm for the pass and is
    // served at an ordinary wake's cost.
    arm: async () => {
      if (armed == host.version() || !owed()) return
      armed = host.version()
      await host.arm(host.soon(), 'deploy')
    },
    work: async () => {
      if (owed()) await host.maintenance(install)
      return null
    },
    // An analysis reads every row of its table's indexes, so it is never a
    // waking request's to pay. A table whose analysis fails stays owed and is
    // reported, and the next alarm tries it again.
    statistics: async () => {
      if (unanalyzed === false) return null
      let left = host.analyze(0)
      try {
        for (let n = 0; n < ANALYSES && left; n++) {
          if (n) await host.yielded()
          left = host.analyze(1)
        }
      } catch (error) {
        unanalyzed = null
        // A stopped object's alarm comes back for the rest.
        if (stopped(error)) throw error
        host.report(error, 'planner statistics')
        return null
      }
      unanalyzed = left > 0
      return left ? host.soon() : null
    },
  }
}
