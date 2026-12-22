// The functions behind the harness's own tools, exported as
// `@yaks/harness/tools`: the facet a `yak` host takes from the harness when a
// config lists it as a plugin (@yaks/cli `compose`), beside every other
// package's.
//
// `session_new` and `session_send` write a line that asks a transcript for a
// turn, and wait for the reply: the entry the transcript settles on. Neither
// runs the transcript. A session whose run goes on outside the graph gives no
// reply until that run ends, so a send to it knocks instead, and it hears the
// knock at its next tool call (@yaks/session's bus); a send that starts such a
// run again answers once it has started. The runner does, wherever the host's effects are
// worked (./effects.ts): a box's `yak serve`, or another process explicitly
// serving the effects role. Drawing the reply is the caller's: a line
// on a command line, the harness itself under `--tui` (./view.ts).
// `model_list` lists a configured provider's catalog, signed in as the
// harness signs in to it, and `model_pin` pins the default to one routed
// model or clears the pin. A tool answers, it does not write to a terminal.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { identityEid } from '@yaks/graph/identity'
import { Refused } from '@yaks/graph/errors'
import { edgeEid, linking } from '@yaks/edge'
import { quoted } from '@yaks/memory'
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
import {
  ask,
  askedOf,
  handoffOf,
  newestOf,
  planWaitLine,
  requested,
  seqOf,
  textOf,
  usingOf,
} from '@yaks/session'
import { human } from '@yaks/id'
import { changes } from '@yaks/session/wait'
import { begin, seed, through } from './agent.ts'
import {
  defaultOffering,
  defaultUsing,
  pin,
  routing,
  usingFor,
} from './default.ts'
import { selectedUsing } from './model_selection.ts'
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

// The `using` a call asks for by provider and model name, its rows seeded. A
// model named alone is asked wherever it is served, and only one nothing
// serves yet goes to the default's provider (./default.ts); a
// provider named alone takes the default model only where it is the
// default's.
export let usingNamed = async (
  graph: Graph,
  provider?: string,
  model?: string,
): Promise<Comp> => {
  if (!provider && !model) return await defaultUsing(graph)
  if (!provider) {
    let eid = identityEid(MODEL, [model!])
    let served = await graph.read(line`.serves .edge.to=${eid} .limit=1`)
    if (served.length) return { model: eid }
  }
  let fallback = provider && model ? undefined : await defaultOffering(graph)
  let [p, m] = fallback
    ? await graph.get([String(fallback.provider), String(fallback.model)])
    : []
  provider ??= nameOf(p, PROVIDER)!
  if (!model && provider == nameOf(p, PROVIDER)) model = nameOf(m, MODEL)
  if (!model) throw new Refused(`Choose a model for ${provider}`)
  if (!provider) throw new Refused(`Choose a provider for ${model}`)
  await graph.apply(seed({ provider, model }), { trusted: true })
  return {
    provider: identityEid(PROVIDER, [provider]),
    model: identityEid(MODEL, [model]),
  }
}

// The `using` a follow-up asks with: the one in force, changed only by what
// the send names. A provider named alone keeps the model in force, and a model
// named alone keeps the provider in force while it serves that model, so a
// session spawned on a command line goes on there.
let following = async (
  graph: Graph,
  prior: Comp | undefined,
  provider?: string,
  model?: string,
): Promise<Comp> => {
  if (!prior) return await usingNamed(graph, provider, model)
  let [p, m] = await graph.get([
    String(prior.provider ?? ''),
    String(prior.model ?? ''),
  ])
  let held = nameOf(p, PROVIDER)
  if (!model && (!provider || provider == held && !prior.grade)) return prior
  if (model && !provider && prior.provider) {
    let edge = edgeEid(
      String(prior.provider),
      'serves',
      identityEid(MODEL, [model]),
    )
    let [served] = await graph.get([edge], ['serves'])
    if (served?.serves) provider = held
  }
  return await usingNamed(graph, provider, model ?? nameOf(m, MODEL))
}

// What a session is doing while it is still working: owing a turn, owing a
// tool's answer, or waiting for a place to run.
let WORKING = ['pending', 'running', 'queued']

// A transcript's newest entry, read alone: a reply to a long transcript never
// reads the rest of it.
let newest = async (graph: Graph, s: Eid): Promise<Bundle[]> => {
  let last = await newestOf(graph, s)
  return last ? [last] : []
}

// Wait for the reply: once the session's own computed status (@yaks/session
// status.ts, one statement over the store) says it is no longer working, where
// it settled — the newest entry, which is the model's reply, or the error or
// stop it ended on. A host winding down stops waiting and answers the newest
// entry as it stands; the session goes on wherever it runs.
let settled = async (
  graph: Graph,
  s: Eid,
  stopping?: AbortSignal,
): Promise<Bundle[]> => {
  for await (let done of changes(graph, { signal: stopping })) {
    let [self] = await graph.get([s], ['session'])
    let status = (self?.session as Comp | undefined)?.status
    if (!WORKING.includes(String(status)) || done) {
      return await newest(graph, s)
    }
  }
  throw new Error('wait ended without a final read')
}

// Wait for the run a send asked a command to start: once its process is
// launched (@yaks/spawn stamps a pid and clears the last run's exit), the
// session as it stands, for that run gives no reply until it ends; one that
// failed to launch answers where it settled.
let begun = async (
  graph: Graph,
  s: Eid,
  request: Eid,
  stopping?: AbortSignal,
): Promise<Bundle[]> => {
  let comps = ['process', 'exit', 'session', 'stop'].filter((c) =>
    graph.vocab.comp(c)
  )
  for await (let done of changes(graph, { signal: stopping })) {
    let [row] = await graph.get([s], comps)
    let status = (row?.session as Comp | undefined)?.status
    let process = row?.process as Comp | undefined
    let active = process?.request
    if (process?.pid != null && !row?.exit && typeof active == 'string') {
      if (active == request) return await graph.get([s])
      let [running, asked] = await graph.get([active, request], ['entry'])
      if (running?.entry && asked?.entry && seqOf(running) >= seqOf(asked)) {
        return await graph.get([s])
      }
    }
    if (
      done || row?.stop ||
      (!WORKING.includes(String(status)) && !await requested(graph, s))
    ) {
      return await newest(graph, s)
    }
  }
  throw new Error('wait ended without a final read')
}

// Whether a provider is a command its runs are processes of (@yaks/spawn).
let commanded = async (graph: Graph, using?: Comp): Promise<boolean> => {
  if (!using?.provider) return false
  let [p] = await graph.get([String(using.provider)], [PROVIDER])
  return (p?.[PROVIDER] as Comp | undefined)?.transport == 'process'
}

// A transcript's statuses once its run is over.
let OVER = ['stopped', 'failed']

// Whether a session's run goes on outside the graph: a command its provider
// runs (@yaks/spawn), started or about to be, or a harness that reads its own
// file. A command's run that has ended is asked for its next run instead; a
// harness's file never is.
export let outside = async (
  graph: Graph,
  s: Eid,
  using?: Comp,
): Promise<boolean> => {
  if (!graph.vocab.comp('knock')) return false
  let comps = ['native', 'process', 'exit', 'session']
  let [row] = await graph.get([s], comps.filter((c) => graph.vocab.comp(c)))
  let self = row?.session as Comp | undefined
  // A harness's own file is never ours to run, over or not.
  if (row && !row.process && self?.transcript) return true
  if (
    !row || row.native || row.exit || self?.ended == true ||
    OVER.includes(String(self?.status))
  ) return false
  return !!row.process || !!self?.transcript || await commanded(graph, using)
}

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
  session_send: async (call, graph) => {
    let args = argsOf(call)
    // The session arrives as its eid: @yaks/tools resolved what was typed (an
    // eid, `S-81`, a run's own id) and refused one that names no session.
    let s = String(args.session)
    let prior = await usingOf(graph, s) ?? await selectedUsing(graph, s)
    // Words about a task's work are kept on the task as well (@yaks/session
    // ./asks.ts), so its next run starts from every ask, not the newest.
    let actor = who(call)
    let body = String(args.text)
    let about = await askedOf(graph, s, word(args, 'task'))
    let provider = word(args, 'provider')
    let model = word(args, 'model')
    let using = prior
    if (provider || model || !prior) {
      let chosen = await following(graph, prior, provider, model)
      using = chosen.provider == prior?.provider && chosen.model == prior?.model
        ? { ...prior, ...chosen }
        : chosen
    }
    // A knock needs no model: the run going on chose its own. One that names
    // a model this graph asks takes the conversation over here, whatever
    // harness ran it so far: that harness may have run out.
    let command = await commanded(graph, using)
    let changed = (provider || model) &&
      (using?.provider != prior?.provider || using?.model != prior?.model)
    let over = (provider || model) && !command
    // The words these come from are linked where they were said (`from`):
    // a knock's are rendered when it is delivered (@yaks/session `owing`),
    // and a native session reads its entry as written, so they are in it.
    let from = (args.from ?? []) as string[]
    let cites = (b: Bundle): Bundle[] => [
      b,
      ...linking(b.entity.eid, 'cites', from),
    ]
    if (!over && !changed && await outside(graph, s, prior)) {
      return await graph.apply(cites({
        ...about ? ask(s, about, body, actor?.by) : {
          entity: { eid: crypto.randomUUID() },
          doc: { body },
          knock: { target: s, ...actor?.by ? { from: actor.by } : {} },
        },
        ...actor ? { $actor: actor } : {},
      }))
    }
    // A transcript whose last turn failed runs again on these words; its
    // sender is told it had failed, and why, so a run that fails the same
    // way again is no surprise and a message is never sent into silence.
    // The store's computed status, one read; the reason only where it failed.
    let [named] = await graph.get([s], ['session'])
    let failed = (named?.session as Comp | undefined)?.status == 'failed'
      ? textOf(await newestOf(graph, s) ?? { entity: { eid: s } })
      : undefined
    let told = (rows: Bundle[]): Bundle[] =>
      failed == undefined ? rows : [
        text(
          call,
          `${named ? human(graph.vocab)(named) : s}'s last turn failed` +
            (failed ? `: ${failed}` : '') +
            '. These words open its next turn.',
        ),
        ...rows,
      ]
    let words = await quoted(graph, from)
    // Taking over another harness's conversation, the model is told so.
    let note = over ? await handoffOf(graph, s) : undefined
    let request = crypto.randomUUID()
    await graph.apply([
      ...note
        ? [{
          entity: { eid: crypto.randomUUID() },
          entry: { session: s },
          content: { body: note },
          notice: {},
          $actor: through(s),
        }]
        : [],
      ...cites({
        entity: { eid: request },
        entry: { session: s },
        content: { body: [body, words].filter(Boolean).join('\n\n') },
        ...using ? { using } : {},
        $actor: through(s, caller(call)),
      }),
      // The request says it to the session, so its copy on the task is
      // marked said: nothing hears it a second time.
      ...about
        ? cites({
          ...ask(s, about, body, actor?.by),
          ...graph.vocab.comp('notified') ? { notified: {} } : {},
          ...actor ? { $actor: actor } : {},
        })
        : [],
    ])
    if (args.wait === false) return told(await graph.get([s]))
    return told(
      command
        ? await begun(graph, s, request, host?.stopping)
        : await settled(graph, s, host?.stopping),
    )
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
