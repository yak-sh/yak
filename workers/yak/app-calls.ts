// An app's recorded calls run by this Worker over the door of the store that
// owes them (./app-relay.ts). The store tells of the tool a call names, runs one
// that needs only its graph and records the answer (@yaks/tools/call-door); a
// tool that waits on something outside runs here, so the store waits on none.
import { shellTool } from '@yaks/builders/shell'
import type { Claim, Handler, Handlers } from '@yaks/effects'
import { runs as faceRuns } from '@yaks/face/tools'
import type { Bundle, Comp, Graph, NamedTool } from '@yaks/graph'
import { writes as mayWrite } from '@yaks/member'
import type { App, Space } from '@yaks/platform/directory-types'
import { shellLend } from '@yaks/sandbox/shell'
import { runner } from '@yaks/tools'
import { callsOver, type Landing } from '@yaks/tools/call-door'
import { caught } from '@yaks/workerd/defects'
import { commanding } from './app-commanding.ts'
import type { appStore } from './directory.ts'
import type { Env } from './env.ts'
import { reaching } from '@yaks/store/store-graph'
import { storeWorkspace } from './sandbox.ts'

type Run = NamedTool['run']

// The face tools that wait on inference, thumbnails or uploads. The others
// match by the index, which stays in the store.
let FACES = ['face_detect', 'face_scan_photo', 'face_crop', 'face_embed']

/** The handlers of the calls `store` owes, for one run held under `claim`. */
export let calling = (
  { env, store, space, app, door, graph, claim }: {
    env: Env
    /** the store that rang */
    store: string
    space: Space
    app: App
    door: ReturnType<typeof appStore>
    graph: Graph
    claim?: Claim
  },
): Handlers => {
  let calls = callsOver(reaching(door))
  let { turns, command } = commanding({ env, space, app, door })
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

  // The body of a tool that waits on something outside, or nothing for one the
  // store runs.
  let outside = (name: string): Run | undefined => {
    if (FACES.includes(name)) {
      return async (call) => {
        let { facesAt } = await import('./app-faces.ts')
        let at = facesAt({ env, space, app, door, graph })
        return await faceRuns(null, { access: at.access })[name](call, at.graph)
      }
    }
    if (name == 'builder_shell') {
      return shellTool(
        shellLend(async (actor) => {
          let { level } = await calls.caller(actor)
          return {
            edits: mayWrite(level as Parameters<typeof mayWrite>[0]),
            use: (run) => storeWorkspace(env, space, app.eid, run),
          }
        }),
        { report },
      ).run
    }
  }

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
      : outside(tool.name) ?? ((call) => calls.run(call))
    await runner(records, {
      tools: [{ ...tool, run: body }],
      takes: (call) => !call.entry,
      owner: claim.token,
      gone: async (holder) => !await calls.live(holder),
      // The app's worker may have sent or spent already. A shell job is found
      // again by its receipt, and the other tools write the same rows again.
      repeats: (tool) => def?.worker == null || !!tool.readOnly,
      report,
      clock: env.CLOCK,
    }).due(event.entity.eid, { defer: attempt?.defer })
  }
  return { call_ready: run, call_woken: run }
}
