// The platform's own writes to one store. The guard (./store-guard.ts) asks
// whether an actor may write the app, and stands down while one of these runs,
// as @yaks/graph then admits the server-owned properties (`trusted`).
//
// Storage is synchronous and a Durable Object is single-threaded, so an apply
// runs from the line that sets the flag to the line that clears it without
// yielding: no other batch can be between the two. The failure it could have is
// the safe one: a flag cleared too early leaves the guard on, which refuses a
// write rather than admitting one.
import { signed } from '@yaks/api'
import type { Actor, AdmitOpts, ApplyOpts, Bundle, Graph } from '@yaks/graph'
import { instrumentActor } from '@yaks/platform/instrument'

type Written = ReturnType<Graph['apply']> | ReturnType<Graph['admit']>

/** One store's trusted writes. */
export type KernelWrites = {
  /** whether the batch running now came in at the kernel's door */
  running: () => boolean
  /** runs synchronous work as the kernel's */
  during: <T>(body: () => T) => T
  /** applies rows with whatever signature they carry, such as a tool's answer
   * signed as its caller */
  asIs: (rows: Bundle[], opts?: AdmitOpts, admission?: boolean) => Written
  /** applies rows as the caller the door decided on */
  trust: (rows: Bundle[], who: Actor | null, opts?: ApplyOpts) => Written
  /** a graph whose writes are the kernel's, on a branch where one is named */
  graph: (graph: Graph, branch?: number) => Graph
  /** the graph a tool runner records its calls in */
  records: (graph: Graph, app: string | null, branch?: number) => Graph
}

/** The trusted writes of the store whose graph stands now.
 *
 * ```ts
 * import type { Graph } from '@yaks/graph'
 * import { kernelWrites } from '@yaks/store/kernel-writes'
 * import { equal } from '@yaks/testing'
 * let during: boolean[] = []
 * let writes = kernelWrites(() => ({
 *   apply: (rows: unknown) => {
 *     during.push(writes.running())
 *     return rows
 *   },
 * }) as unknown as Graph)
 * writes.asIs([])
 * equal([...during, writes.running()], [true, false])
 * ```
 */
export let kernelWrites = (graph: () => Graph): KernelWrites => {
  let running = false
  let during = <T>(body: () => T): T => {
    let was = running
    running = true
    try {
      return body()
    } finally {
      running = was
    }
  }
  let asIs = (rows: Bundle[], opts: AdmitOpts = {}, admission = false) =>
    during(() =>
      graph()[admission ? 'admit' : 'apply'](
        rows.map((b) =>
          b.$actor ? { ...b, $actor: instrumentActor(b.$actor)! } : b
        ),
        { ...opts, trusted: true },
      )
    )
  // On a branch's graph, `branch` names it, so the kernel's writes land there
  // and not on main.
  let kernel = (g: Graph, branch?: number): Graph => {
    let on = <T extends object>(opts?: T) =>
      branch == null ? opts : { ...opts, branch }
    return {
      ...g,
      apply: (rows, opts) => asIs(rows, on(opts)),
      admit: (rows, opts) => asIs(rows, on(opts), true),
    }
  }
  return {
    running: () => running,
    during,
    asIs,
    trust: (rows, who, opts = {}) => asIs(signed(rows, who), opts),
    graph: kernel,
    // A builder opens a transcript through the tool runner. An otherwise
    // unsigned turn is signed here, where it is known to come from automation.
    // An unsigned turn from an open app's page belongs to nobody.
    records: (g, app, branch) => {
      let records = kernel(g, branch)
      if (!app) return records
      return {
        ...records,
        apply: (rows, opts) => {
          let turn = rows.some((b) => b.entry && b.using && !b.ask)
          let automatic = turn && !rows.some((b) => b.$actor)
          return records.apply(
            automatic ? signed(rows, { by: app }) : rows,
            opts,
          )
        },
      }
    },
  }
}
