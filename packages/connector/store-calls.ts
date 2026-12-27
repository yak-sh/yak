// An app's recorded calls run outside the store that owes them, over its door.
// The store tells of the tool a call names, runs one that needs only its graph
// and records the answer (@yaks/tools/call-door); a tool that waits on
// something outside runs here, so the store waits on none.
import type { Claim, Handler, Handlers } from '@yaks/effects'
import type { Clock } from '@yaks/fp'
import type { Bundle, Comp, Graph, NamedTool } from '@yaks/graph'
import { runner } from '@yaks/tools'
import { callsOver, type Landing } from '@yaks/tools/call-door'
import { caught } from '@yaks/workerd/defects'
import type { AppCommands } from './app-command-run.ts'
import { type StoreAt, storeCommands } from './store-commands.ts'

type Run = NamedTool['run']

/** What a tool run outside its store reaches. */
export type OutsideAt<E> = StoreAt<E> & {
  graph: Graph
  /** who a call acts as, as the store judges them */
  caller: ReturnType<typeof callsOver>['caller']
  report: (error: unknown) => void
}

/** What a host lends the calls its apps' stores owe. */
export type StoreCallHost<E> = {
  commandAt: AppCommands<E>['commandAt']
  /** the body of a tool that waits on something outside, or nothing for one
   * the store runs */
  outside: (name: string, at: OutsideAt<E>) => Run | undefined
}

/** The handlers of the calls `store` owes, for one run held under `claim`. */
export let storeCalls = <E extends { CLOCK?: Clock }>(
  host: StoreCallHost<E>,
) =>
(
  { store, graph, claim, ...at }: StoreAt<E> & {
    /** the store that rang */
    store: string
    graph: Graph
    claim?: Claim
  },
): Handlers => {
  let calls = callsOver(at.go)
  let { turns, command } = storeCommands(host.commandAt)(at)
  let report = (error: unknown) =>
    void caught(error, { request: 'tool', store })
  let records = {
    ...graph,
    address: turns.address,
    apply: (
      rows: Bundle[],
      o: Omit<Landing, 'say'> & { receipt?: unknown } = {},
    ) =>
      calls.land(rows, {
        say: !!o.receipt,
        check: o.check,
        branch: o.branch,
      }),
  } as unknown as Graph

  let lent = { ...at, graph, caller: calls.caller, report }
  let run: Handler = async (event, _tx, _write, attempt) => {
    // The claim is what tells the store this call's holder is at work.
    if (!claim) throw new Error('a relayed call runs only under its claim')
    let [call] = await graph.get([event.entity.eid])
    let to = (call?.call as Comp | undefined)?.to
    if (!to) return
    let told = await calls.tool(String(to))
    // A tool the store lacks is left for whoever has it, as its runner leaves it.
    if (!told) return
    let { command: def, ...tool } = told
    let body: Run = def?.worker != null
      ? (call) => command(tool.name, def, call, undefined as never)
      : host.outside(tool.name, lent) ?? ((call) => calls.run(call))
    await runner(records, {
      tools: [{ ...tool, run: body }],
      takes: (call) => !call.entry,
      owner: claim.token,
      gone: async (holder) => !await calls.live(holder),
      // The app's worker may have sent or spent already. A shell job is found
      // again by its receipt, and the other tools write the same rows again.
      repeats: (tool) => def?.worker == null || !!tool.readOnly,
      report,
      clock: at.env.CLOCK,
    }).due(event.entity.eid, { defer: attempt?.defer })
  }
  return { call_ready: run, call_woken: run }
}
