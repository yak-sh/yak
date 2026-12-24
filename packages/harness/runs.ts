// The functions behind the harness's own tools, exported as
// `@yaks/harness/tools`: the facet a `yak` host takes from the harness when a
// config lists it as a plugin (@yaks/cli `compose`), beside every other
// package's.
//
// `session_new` writes a line that asks a new transcript for a turn, and waits
// for the reply: the entry the transcript settles on. It does not run the
// transcript. The runner does, wherever the host's effects are worked
// (./effects.ts): a box's `yak serve`, or another process explicitly serving
// the effects role. Saying more to a session is @yaks/session's `session_send`.
// Drawing the reply is the caller's: a line on a command line, the harness
// itself under `--tui` (./view.ts).
// `model_list` lists a configured provider's catalog, signed in as the
// harness signs in to it, and `model_pin` pins the default to one routed
// model or clears the pin. A tool answers, it does not write to a terminal.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { BEST, type Runs } from '@yaks/graph/tools'
import type { Host } from '@yaks/host'

import { MODEL, PROVIDER, windows } from '@yaks/model'
import { WORK, type Work } from '@yaks/model/route'
import {
  absent,
  and,
  conjoin,
  eq,
  fields,
  line,
  list,
  parse,
  stringify,
  sub,
} from '@yaks/query'
import { bakeoff, told } from '@yaks/session/bakeoff'
import { planWaitLine } from '@yaks/session'
import { human } from '@yaks/id'
import { begin } from './agent.ts'
import {
  defaultOffering,
  defaultUsing,
  pin,
  routing,
  usingFor,
} from '@yaks/session/default'
import { usingNamed } from '@yaks/session/using'
import { settled, WORKING } from '@yaks/session/reply'
import { configured, lending } from './providers.ts'
import { signins } from '@yaks/connections'
import * as systemProcess from '@yaks/process/system'
import { hosted } from './store.ts'
import { homeAt } from './session_machines.ts'
import { conversations } from './conversations.ts'
import { openingFor } from './instructions.ts'
import { ORACLE } from '@yaks/topic'
import { sessionHome } from '@yaks/machine/targets'

type Args = Record<string, unknown>
let word = (args: Args, name: string): string | undefined => {
  let v = args[name]
  return typeof v == 'string' ? v : undefined
}

let nameOf = (row: Bundle | undefined, comp: string) =>
  (row?.[comp] as Comp | undefined)?.name as string | undefined

// Who called: what they asked a session is theirs (@yaks/tools signs the call
// with its caller).
let caller = (call: Bundle): Eid | undefined => who(call)?.by

let text = (call: Bundle, body: string): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  content: { body },
  output: { source: call.entity.eid },
})

export type { Listed } from '@yaks/model'

// The sessions not over, the ones a caller most likely means: a graph holds
// tens of thousands of finished ones, more than one answer may hold. The mark
// answers this without reading an entry (@yaks/session/ended).
let LIVE = '.session !session.ended'
// What a row of the page carries: the session, its status among it, when and by
// whom it began, what it was spawned under, its title and how its process
// exited. Its command line and the sizes of its context are kilobytes each, so
// they are read from the session itself (`graph_show`), or by a query naming
// `*`.
let SHOWN = line`?created ?spawned ?doc ?exit`

// One room reading applies to the queue, so report it once for the sessions
// in this page whose start is still owed.
let waitingStarts = async (graph: Graph, page: Bundle[]): Promise<string> => {
  let waiting = page.filter((b) =>
    WORKING.includes(String((b.session as Comp).status)) &&
    (b.session as Comp).status != 'running'
  )
  if (!waiting.length || !graph.vocab.prop('effect', 'waiting')) return ''
  // The queue's head is the one that last asked for room: the start it last
  // deferred says why, whichever task's priority put it first.
  let [head] = await graph.read(
    line`.effect.handler=spawn_start .effect.state=pending .effect.waiting .order=-effect.next .limit=1`,
  )
  let reason = (head?.effect as Comp | undefined)?.waiting
  if (typeof reason != 'string') return ''
  let runs = await graph.read(and(
    eq('effect.handler', 'spawn_start'),
    eq('effect.state', 'pending'),
    absent('effect.target.entry.session.native'),
    eq(
      'effect.target.entry.session',
      list(...waiting.map((b) => b.entity.eid)),
    ),
    fields('effect.target.entry.session'),
  ))
  let pending = new Set(runs.map((b) => (b.entry as Comp | undefined)?.session))
  let shown = waiting.filter((b) => pending.has(b.entity.eid)).map(
    human(graph.vocab),
  )
  return shown.length ? `${shown.join(', ')} — ${reason}.` : ''
}

// One page of sessions, newest first unless the query orders them, and a last
// row saying how to read on when more match. The page reads one row past its
// size to learn that; a query with a `.limit` of its own has chosen its window
// and comes back as it asked.
let sessionList: Runs[string] = async (call, graph) => {
  let args = argsOf(call)
  let query = String(args.query ?? '').trim() || LIVE
  let size = Number(args.limit) > 0 ? Math.floor(Number(args.limit)) : BEST
  // The caller's line is parsed, never spliced: its clauses sit beside the
  // page's own, so nothing it says can reach past `.session`.
  let asked = parse(query)
  let rows = await graph.read(and(
    ...parse(line`.session`).clauses,
    ...asked.clauses,
    ...parse(line`.order=-created.at .limit=${size + 1} ${sub(SHOWN)}`)
      .clauses,
  ))
  let page = rows.slice(0, size)
  let [waiting, budget] = await Promise.all([
    waitingStarts(graph, page),
    planWaitLine(graph, page),
  ])
  if (rows.length <= size && !waiting && !budget) return page
  // The first `.after` of a query is the one it reads from, so the next page's
  // query replaces the cursor this one arrived with.
  let rest = asked.clauses.filter((c) => c.kind != 'after')
  let next = rows.length > size && conjoin(
    stringify(and(...rest)),
    `.after=${page.at(-1)!.entity.eid}`,
  )
  return [...page, {
    entity: { eid: '$said' },
    content: {
      body: [
        waiting,
        budget,
        next && (
          `More sessions match than this page of ${size}. Query ` +
          `\`${next}\` reads the next page, a larger limit a longer one, and ` +
          `query \`.session\` every status.`
        ),
      ].filter(Boolean).join('\n\n'),
    },
    output: { source: call.entity.eid },
  }]
}

/** The functions behind the tools the harness declares (./vocab.json). */
export let runs = (host?: Host): Runs => ({
  ...conversations(host),
  session_home: async (call, graph) => {
    let args = argsOf(call)
    return await sessionHome(
      graph,
      String(args.session),
      String(args.workspace),
      word(args, 'cwd'),
    )
  },
  session_list: sessionList,
  session_new: async (call, graph) => {
    let args = argsOf(call)
    let prompt = word(args, 'prompt')
    if (!prompt && args.tui !== true) {
      throw new Refused('session new needs a prompt without --tui')
    }
    let provider = word(args, 'provider')
    let model = word(args, 'model')
    let tier = word(args, 'tier')
    let kind = word(args, 'kind') as Work | undefined
    let work = word(args, 'work')
    let using = model || provider
      ? await usingNamed(graph, provider, model)
      : tier || kind
      ? { grade: tier ?? WORK[kind!], work: kind ?? 'code' }
      : work
      ? await usingFor(graph, work)
      : await defaultUsing(graph)
    let effort = word(args, 'effort')
    // A session opened on a topic wears the oracle unless it names another.
    let topic = word(args, 'topic')
    let persona = word(args, 'persona') ?? (topic ? ORACLE : undefined)
    let home = args.workspace
      ? {
        workspace: String(args.workspace),
        ...args.cwd ? { cwd: String(args.cwd) } : {},
      }
      : homeAt(undefined, word(args, 'cwd'))
    let id = crypto.randomUUID()
    let via = who(call)?.via
    let opened = await openingFor(
      graph,
      home,
      host?.workspaces,
      { persona, work, topic, starter: via },
    )
    let s = await begin(graph, prompt || undefined, {
      eid: id,
      home,
      ...opened,
      work,
      ...topic ? { topic } : {},
      by: caller(call),
      via,
      using: { ...using, ...effort ? { effort } : {} },
    })
    return prompt && args.wait !== false
      ? await settled(graph, s, host?.stopping)
      : await graph.get([s])
  },
  model_list: async (call, graph) => {
    if (!host) throw new Error('model list needs a host')
    let provider = word(argsOf(call), 'provider') ??
      nameOf(
        (await graph.get([String((await defaultOffering(graph))?.provider)]))[
          0
        ],
        PROVIDER,
      )
    let h = hosted(host)
    let served = await configured(
      h.plugins,
      lending(h, signins(h), fetch, systemProcess.env.get),
    )
    let model = provider ? served[provider] : undefined
    if (!model?.list) {
      throw new Refused(
        `${provider ?? 'The default provider'} is not a provider this ` +
          `config names: ${Object.keys(served).join(', ') || 'none'}`,
      )
    }
    let models = await windows(graph, await model.list())
    return [text(
      call,
      [
        `models from ${provider}`,
        ...models.map(({ name, context }) =>
          `  ${name}` + (context ? `  ${context} tokens` : '')
        ),
      ].join('\n'),
    )]
  },
  model_bakeoff: async (call, graph) => [
    text(call, told(await bakeoff(graph, Date.now()))),
  ],
  model_pin: async (call, graph) => {
    let args = argsOf(call)
    let model = word(args, 'model')
    if (model && args.clear) {
      throw new Refused('Name a model to pin, or --clear, not both')
    }
    if (model || args.clear) await pin(graph, model, { by: caller(call) })
    let routes = (await routing(graph)).map((r) => r.name)
    let using = await defaultUsing(graph)
    let name = using.grade
      ? `the ${using.grade} tier`
      : nameOf((await graph.get([String(using.model)]))[0], MODEL)
    let now = `${name}${using.why ? ` (${using.why})` : ''}`
    return [text(
      call,
      model
        ? `The default is pinned to ${model}. Every native session that ` +
          `names no model asks it, heal's fixers among them, until ` +
          `\`yak model pin --clear\`.`
        : `${args.clear ? 'The pin is cleared. ' : ''}The default is ${now}.` +
          ` It routes: ${routes.join(', ') || 'no models'}.`,
    )]
  },
})
