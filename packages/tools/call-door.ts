// What a store answers a host that runs its recorded calls over its door: the
// tool a call names, the body of a tool that needs only the store's graph, the
// call's record as it lands, and whether a claim's holder is still at work. The
// host's runner (./runner.ts) keeps the claim and runs every tool that waits on
// something outside, so the store waits on none.
import type { Actor, Bundle, Comp, Eid, Graph, NamedTool } from '@yaks/graph'
import { asking } from '@yaks/graph/asker'
import { who } from '@yaks/graph/call'
import { decode, stringify } from '@yaks/vocab/wire'
import type { ToolDef } from './declared.ts'
import { type Go, posting } from './over.ts'
import { answerOf, worded } from './result.ts'

/** A tool as its store tells of it: all of it but its code. `command` is its
 * definition where it is one of the app's own. */
export type Told = Omit<NamedTool, 'run'> & { command?: ToolDef }

/** Who a call runs as in this app, and the level they hold there. */
export type Standing = { person: string | null; level: string | null }

/** How a batch lands: `say` words the answer written in it on its result,
 * `check` rehearses it and keeps nothing, and `branch` writes it there. */
export type Landing = { say?: boolean; check?: boolean; branch?: number }

/** The store's half. */
export type Calls = {
  caller: (actor: Actor | undefined) => Promise<Standing>
  /** the tool a call's `to` names, if the store has it */
  tool: (to: string) => NamedTool | undefined
  command: (name: string) => ToolDef | undefined
  /** the graph its tools read and write */
  graph: () => Graph
  /** the graph its calls are recorded in */
  records: () => Graph
  /** whether the holder of a claim is still running its call */
  live: (holder: Eid) => boolean | Promise<boolean>
}

/** The host's half: {@link Calls} over the door. */
export type CallsOver = {
  tool: (to: string) => Promise<Told | null>
  run: (call: Bundle) => Promise<Bundle[]>
  land: (bundles: Bundle[], how?: Landing) => Promise<Bundle[]>
  caller: (actor: Actor | undefined) => Promise<Standing>
  live: (holder: Eid) => Promise<boolean>
}

let TOOL = '/calls/tool'
let RUN = '/calls/run'
let LAND = '/calls/land'
let LIVE = '/calls/live'
let CALLER = '/calls/caller'

let told = (value: unknown) =>
  new Response(stringify(value), {
    headers: { 'content-type': 'application/json' },
  })

/** The receipt that words an answer as it was written, on the result the batch
 * holds (./runner.ts `land`); none where it holds no result. */
export let saying = (
  bundles: Bundle[],
): ((applied: Bundle[]) => Bundle[]) | undefined => {
  let ended = bundles.find((b) => b.result)
  if (!ended) return undefined
  let call = String((ended.result as Comp).call)
  return (applied: Bundle[]): Bundle[] => [{
    entity: ended.entity,
    content: { body: worded(answerOf(applied, call)) },
  }]
}

/** Run a tool's body in its store for `call`, naming who asked. */
export let within = <T>(tool: NamedTool, call: Bundle, work: () => T): T => {
  let via = who(call)?.via
  return asking({ door: tool.name, ...via && { session: via } }, work)
}

/** Those paths, for a host to serve to requests it trusts and to nobody else
 * (@yaks/api `Options.trusted`). */
export let callDoor = (
  calls: () => Calls,
): Record<string, (request: Request, graph: Graph) => Promise<Response>> => ({
  [TOOL]: async (request) => {
    let { to } = await request.json() as { to: string }
    let at = calls(), tool = at.tool(to)
    if (!tool) return told(null)
    let { run: _, ...rest } = tool
    return told({ ...rest, command: at.command(tool.name) })
  },
  [RUN]: async (request, graph) => {
    let { call: said } = await request.json() as { call: Bundle }
    let [call] = decode(graph.vocab, [said])
    let at = calls(), to = String((call.call as Comp).to)
    let tool = at.tool(to)
    if (!tool) throw new Error(`this store has no tool ${to}`)
    return told(await within(tool, call, () => tool.run(call, at.graph())))
  },
  [LAND]: async (request, graph) => {
    let { bundles: said, say, check, branch } = await request.json() as
      & { bundles: Bundle[] }
      & Landing
    let bundles = decode(graph.vocab, said)
    // A branch's write is the tool's own, held to its caller as any is.
    if (branch != null) {
      return told(await calls().graph().apply(bundles, { branch, check }))
    }
    let receipt = say ? saying(bundles) : undefined
    return told(
      await calls().records().apply(bundles, {
        trusted: true,
        ...check ? { check } : {},
        ...receipt ? { receipt } : {},
      }),
    )
  },
  [LIVE]: async (request) => {
    let { holder } = await request.json() as { holder: Eid }
    return told(await calls().live(holder))
  },
  [CALLER]: async (request) => {
    let { actor } = await request.json() as { actor?: Actor }
    return told(await calls().caller(actor))
  },
})

/** A store's calls over its door, which `go` reaches with whatever makes the
 * store trust this host. */
export let callsOver = (go: Go): CallsOver => {
  let post = posting(go)
  return {
    tool: (to) => post(TOOL, { to }),
    run: (call) => post(RUN, { call }),
    land: (bundles, how) => post(LAND, { bundles, ...how }),
    caller: (actor) => post(CALLER, { actor }),
    live: (holder) => post(LIVE, { holder }),
  }
}
