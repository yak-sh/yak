// A store's deployment pass: the rows a release ships and the start-up runs it
// owes, made once a release, or once a Worker version for a platform store.
// A platform store's start-up runs are done by the kernel, a Worker of its own
// that goes live after the store does, so the pass is made again for each
// version of the kernel the store hears from.
// Loading an incarnation derives no work, sweeps no history and inspects no
// owed targets. What the pass leaves, rows a rule still owes and planner
// statistics, is the alarm's, never the request's that ran it. The host lends
// its graph, its slots, its effects and its alarm.
import type { Bundle, Graph } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import { stopped } from '@yaks/workerd/defects'
import { caller, newer, type Version } from '@yaks/workerd/worker-version'
import { owedLenses } from './lens-install.ts'

type At = number | null

/** What a store lends its deployment pass. */
export type StoreDeploymentHost = {
  /** whether this is an app's store, not one of the platform's own */
  app: () => boolean
  /** the Worker version the object runs under */
  version: () => string | null
  /** the kernel's script name, which its requests say */
  kernel: () => string
  now: () => number
  read: (
    key: 'deployed' | 'descriptions' | 'release' | 'kernel',
  ) => string | null
  write: (key: 'deployed' | 'kernel', value: string) => void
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
  /** arms the alarm for a pass a platform store owes, given what a request
   * says of its caller */
  arm: (headers: Headers) => Promise<void>
  /** the alarm's: runs the pass where one is owed, and when the next is due */
  work: () => Promise<At>
  /** the alarm's: planner statistics, and when the next are due */
  statistics: () => Promise<At>
}

/** The most tables one alarm analyzes. The object yields between them, so this
 * bounds the alarm, not a request's wait; a deploy owes a few, and only growth
 * or a store's first statistics owe every table holding rows. */
let ANALYSES = 50

// The newest kernel heard, and when its data is due to be installed: kept, so
// an eviction meanwhile loses nothing, and without `due` once it is.
type Kernel = Version & { due?: number }

/** How long after a new kernel is first heard its data is installed, in ms.
 * Versions overlap as one goes live: on 2026-12-28 the kernel before answered
 * calls for 19 seconds more, and would install its own data (T-11992). */
export let SETTLE = 60_000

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

  let kernel = (): Kernel | null => {
    let kept = host.read('kernel')
    return kept ? JSON.parse(kept) : null
  }

  // When the pass is due for the kernel a request came from, where that is news.
  // A store that runs in the kernel's own Worker has the pass of its own version.
  let hear = (headers: Headers): At => {
    if (host.app()) return null
    let version = caller(headers)
    if (!version || version.worker != host.kernel()) return null
    if (version.id == host.version()) return null
    let last = kernel()
    if (last && !newer(version, last)) return null
    let due = host.now() + SETTLE
    host.write('kernel', JSON.stringify({ ...version, due }))
    return due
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
    arm: async (headers) => {
      let due = hear(headers)
      if (due != null) await host.arm(due, 'kernel deploy')
      if (armed == host.version() || !owed()) return
      armed = host.version()
      await host.arm(host.soon(), 'deploy')
    },
    work: async () => {
      let was = kernel()
      let ready = was?.due != null && was.due <= host.now()
      if (ready || owed()) await host.maintenance(install)
      // A newer one may have been heard as this one's pass was made.
      if (ready && kernel()?.id == was!.id) {
        host.write('kernel', JSON.stringify({ ...was, due: undefined }))
      }
      return kernel()?.due ?? null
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
