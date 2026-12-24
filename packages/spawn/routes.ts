// The routes facet, exported as `@yaks/spawn/routes`: where another host asks
// this machine to run an agent, `POST /session/spawn` with a brief, to say
// something to one it asked for, `POST /session/send` with its session and the
// words, and to stop it, `POST /session/stop` with its session. The brief
// is filed as a task (`task_new`) and an agent is started on it
// (`session_spawn`), both called as whoever the host says is asking, the way a
// door calls any tool: through a tunnel, that is the persona the tunnel's
// config names, through the session standing for the conversation the request
// came from (@yaks/tunnel/routes `arrived`). So the run's final report knocks
// that session (./completion.ts), and the knock goes back to the conversation
// the way any news for it does (@yaks/tunnel/effects). A stop is
// `session_stop` and words are `session_send`, called the same way, on a run
// the session it comes through started: a host reaches only what it asked for.
//
// The route says nothing of who may ask, as @yaks/harness's `/model/step`
// says nothing: a machine opens it the way it opens any path, such as
// @yaks/tunnel's `callers.operator.routes`. A request nobody is named for is
// refused.

import type { Authenticate, Route } from '@yaks/api'
import { fault } from '@yaks/api/refuse'
import type { Actor, Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import { labelOf } from '@yaks/model'
import { line } from '@yaks/query'
import { startedBy } from '@yaks/session'
import type { Runner } from '@yaks/tools'
import { type Call, caller, Fault } from './call.ts'
import {
  type Asked,
  PATH,
  SEND,
  type Spawned,
  STOP,
  type Stopping,
  type Telling,
} from './remote.ts'

export {
  type Asked,
  PATH,
  SEND,
  type Spawned,
  STOP,
  type Stopping,
  type Telling,
}

/** What a config file can set for this facet. */
export type Options = {
  /** the provider a run asked for here uses, by name (default `claude`) */
  provider?: string
}

/** What this facet reads off the host: the graph, who a request is from, the
 * runner its tools are called through, and the machine's own name (default
 * its hostname). */
export type Hosting = {
  graph: Graph
  who: Authenticate
  runner?: Runner
  machine?: string
}

let refused = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

let str = (v: unknown) => typeof v == 'string' ? v.trim() : ''

/** `POST /session/spawn`: the brief filed as a task and an agent started on
 * it, answered at once with both ({@link Spawned}). `POST /session/send`: words
 * to the run of a session the caller started, said once for each `key`.
 * `POST /session/stop`: that run, asked to stop. Both answer the session. */
export let routes = (host: Hosting, options: Options = {}): Route[] => [{
  method: 'POST',
  path: PATH,
  handle: asking(host, async (call, asked: Partial<Asked>) => {
    let brief = str(asked.brief)
    if (!brief) return refused(400, 'arguments', 'give the agent a brief')
    let run = await spawn(host.graph, call, {
      brief,
      title: str(asked.title) || brief.split('\n')[0].slice(0, 120),
      model: str(asked.model),
    }, options.provider ?? 'claude')
    return Response.json({ ...run, machine: host.machine ?? Deno.hostname() })
  }),
}, {
  method: 'POST',
  path: SEND,
  handle: asking(host, async (call, asked: Partial<Telling>, actor) => {
    let session = str(asked.session), text = str(asked.text)
    if (!await own(host.graph, session, actor)) return missing(session)
    if (!text) return refused(400, 'arguments', 'say what the words are')
    let key = str(asked.key)
    await call(
      'session_send',
      { session, text, wait: false },
      key ? derivedEid(`session-send|${session}|${key}`) : undefined,
    )
    return Response.json({ session })
  }),
}, {
  method: 'POST',
  path: STOP,
  handle: asking(host, async (call, asked: Partial<Stopping>, actor) => {
    let session = str(asked.session)
    if (!await own(host.graph, session, actor)) return missing(session)
    await call('session_stop', { session })
    return Response.json({ session })
  }),
}]

// Whether the session a request comes through started this run.
let own = async (graph: Graph, session: string, actor: Actor) => {
  let parent = session ? await startedBy(graph, session) : undefined
  return !!parent && parent == actor.via
}

let missing = (session: string) =>
  refused(404, 'missing', `no run ${session} was asked for here`)

// A request answered with what it sent, its tools called as whoever the host
// says asks; a tool's refusal is the request's.
let asking = <T>(
  host: Hosting,
  answer: (call: Call, asked: Partial<T>, actor: Actor) => Promise<Response>,
) =>
async (request: Request) => {
  let actor = await host.who(request)
  if (!actor?.by && !actor?.via) {
    return refused(403, 'nobody', 'an agent is run for somebody')
  }
  let asked = await request.json().catch(() => ({})) as Partial<T>
  if (!host.runner) return refused(503, 'tools', 'this host runs no tools')
  try {
    return await answer(caller(host.runner, actor), asked, actor)
  } catch (e) {
    if (!(e instanceof Fault)) throw e
    return refused(422, e.code, e.message)
  }
}

let spawn = async (
  graph: Graph,
  call: Call,
  asked: Required<Asked>,
  provider: string,
): Promise<Omit<Spawned, 'machine'>> => {
  let made = await call('task_new', { title: asked.title, body: asked.brief })
  let task = made.find((b) => b.task)?.entity.eid
  if (!task) throw new Error('task_new answered no task')
  await call('session_spawn', {
    task,
    provider,
    ...asked.model ? { model: asked.model } : {},
  })
  let [row] = await graph.get([task], ['claim'])
  let session = String((row?.claim as Comp | undefined)?.session ?? '')
  if (!session) throw new Error(`session_spawn left ${task} unclaimed`)
  let name = human(graph.vocab)
  let rows = new Map<string, Bundle>(
    (await graph.get([task, session])).map((b) => [b.entity.eid, b]),
  )
  let model = await modelOf(graph, session)
  return {
    task,
    session,
    names: { task: name(rows.get(task)!), session: name(rows.get(session)!) },
    ...model ? { model } : {},
  }
}

// The model a session's input names, by its label (@yaks/model `labelOf`);
// none where it runs its provider's own.
let modelOf = async (graph: Graph, session: string) => {
  let [first] = await graph.read(
    line`.entry.session=${session}&.using&.fields=using`,
  )
  let eid = (first?.using as Comp | undefined)?.model
  if (!eid) return undefined
  let [row] = await graph.get([String(eid)], ['model'])
  return labelOf(
    row?.model as Comp | undefined,
    (error) => fault(error, 'spawn', { session }),
    String(eid),
  ) || undefined
}
