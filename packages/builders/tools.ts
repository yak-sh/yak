// The on-demand door reconciles a definition now, staged or not. Alternate
// model settings make a shadow variant; `only` and `limit` build some
// bindings and leave the rest as they are. The underlying work still goes
// through a tool call. `build` is that reconciliation for any host's door:
// the box's `builder build` tool below, and a yaks.app store's declared tool.

import type { Actor, Bundle, Comp, Graph, NamedTool } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import type { Host } from '@yaks/host'
import { sha256 } from '@yaks/graph/sha256'
import { withheld, type Withholds } from '@yaks/model'
import { signed } from '@yaks/graph/provenance'
import type { Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { CallError } from '@yaks/tools/errors'
import { resolveReferences, type Runner } from '@yaks/tools'
import { said } from '@yaks/tools/result'
import type { Vocab } from '@yaks/vocab'
import { held } from '@yaks/key'
import { clock, type Options, reconcile } from './build.ts'
import { BUILD_OF, buildOf } from './key.ts'
import { type Desk, modelTool, modelToolEid } from './model.ts'
import { agentTool, stepRuns } from './agent.ts'
import { type Lend, shellTool } from './shell.ts'
import { type Supply, supply } from './supply.ts'
import { choose } from './choice.ts'
import { preserve } from './preserve.ts'
import { standing } from '@yaks/tools/stand'
import { standUp } from './stand.ts'

let str = (v: unknown): string => v == null ? '' : String(v)

let modelReference = {
  inputSchema: { properties: { model: { ref: 'model' } } },
}

/** What `builder build` asks: the builder, and what to build it with. Ids may
 * be any form the graph resolves. */
export type Ask = {
  builder: string
  provider?: string
  model?: string
  template?: string
  input?: Comp
  only?: string[]
  limit?: number
  rebuild?: boolean
  outdated?: boolean
  space?: string
  app?: string
  as?: string
}

// What the model a builder asks is known to make: as its row says, else as
// the host says of the name.
let makes = async (
  graph: Graph,
  model: unknown,
  outputs: Record<string, readonly string[]> = {},
): Promise<readonly string[] | undefined> => {
  let [row] = model ? await graph.get([str(model)], ['model']) : []
  let said = row?.model as Comp | undefined
  return said?.modalities as string[] | undefined ??
    outputs[str(said?.name ?? model)]
}

/** Reconcile one builder now, writing as `actor`, and answer the builds it
 * planned. A builder that is missing or archived, or a name in `only` that no
 * binding holds, is refused. */
export let build = async (
  graph: Graph,
  vocab: Vocab,
  ask: Ask,
  actor: Actor | null,
  options: Omit<Options, 'vocab'> & {
    modelOutputs?: Record<string, readonly string[]>
  } = {},
): Promise<string[]> => {
  let at = await graph.address([ask.builder, ...ask.only ?? []])
  let eid = (id: string) => at.get(id) ?? id
  let builder = eid(ask.builder)
  let [definition] = await graph.get([builder])
  if (!definition?.builder) {
    throw new CallError('refused', `${ask.builder} is no builder`)
  }
  if (definition.archived) {
    throw new CallError('refused', `${human(vocab)(definition)} is archived`)
  }
  await standUp(graph, str((definition.builder as Comp).to), options.stand)
  let kept = await graph.storage.tx((tx) =>
    preserve(tx, definition, vocab, options.image)
  )
  if (kept.length) await graph.apply(signed(kept, actor), { trusted: true })
  let base = definition.using as Comp | undefined
  let sent = definition.sending as Comp | undefined
  let native = sent?.input as Comp | undefined
  let using = {
    ...base,
    ...ask.provider ? { provider: ask.provider } : {},
    ...ask.model ? { model: ask.model } : {},
  }
  let why = options.withholds &&
    (definition.builder as Comp).to == modelToolEid() &&
    withheld(
      options.withholds,
      await makes(graph, using.model, options.modelOutputs),
    )
  if (why) throw new CallError('withheld', why)
  let sending = {
    ...sent,
    ...ask.input == null ? {} : {
      input: {
        ...native,
        ...ask.input,
      },
    },
  }
  let template = ask.template == null
    ? (definition.content as Comp | undefined)?.body
    : ask.template
  let alternate = ask.provider != null || ask.model != null ||
    ask.template != null || ask.input != null
  let variant = alternate
    ? `shadow:${sha256(JSON.stringify([using, sending, template]))}`
    : 'main'
  let only = ask.only?.map(eid)
  let limit = ask.limit
  let result = await graph.storage.tx((tx) =>
    reconcile(
      tx,
      definition,
      {
        ...options,
        vocab,
        variant,
        using,
        sending,
        template: str(template),
        only,
        limit,
        rebuild: ask.rebuild,
        outdated: ask.outdated,
      },
      clock(),
      false,
    )
  )
  // A name no binding holds is a mistake to say, unless the limit cut the
  // run short before reaching it.
  let unbound = (only ?? []).filter((eid) =>
    !result.plans.some((p) => p.holds.includes(eid))
  )
  if (unbound.length && (limit == null || result.plans.length < limit)) {
    let named = (await graph.get(unbound)).map(human(vocab))
    throw new CallError(
      'refused',
      `${named.join(', ')} ${named.length == 1 ? 'is' : 'are'} ` +
        `in no binding of ${human(vocab)(definition)}`,
    )
  }
  if (result.writes.length) {
    await graph.apply(signed(result.writes, actor), { trusted: true })
  }
  // A new build was written under an alias; its key names it now.
  let values = result.plans.map((p) => buildOf(p.builder, p.match, p.variant))
  let found = await held(graph, BUILD_OF, values)
  return values.map((v) => {
    let owner = found.get(v)
    if (!owner) {
      throw new CallError('refused', `No build owns the given key: ${v}`)
    }
    return owner
  })
}

// A host that lends no workspace fails its shell jobs' builds, and the
// host's report hears the fault.
let unlent: Lend = () => {
  throw new Error('This host lends no workspace for shell jobs')
}

export let runs = (
  host: {
    vocab: Vocab
    remote?: Host['remote']
    report?: Host['report']
    tools?: NamedTool[]
    runner?: Runner
  },
  options: Omit<Options, 'vocab'> & {
    desk?: Desk
    modelSelectors?: readonly string[]
    /** what the models a host names make, before a row says */
    modelOutputs?: Record<string, readonly string[]>
    /** the workspace a shell job's calls run in */
    lend?: Lend
  } = {},
): Runs => ({
  builder_model: modelTool(options.desk).run,
  builder_agent: agentTool().run,
  builder_shell: shellTool(options.lend ?? unlent, {
    report: options.report ?? ((err: unknown) => void host.report?.(err)),
  }).run,
  ...stepRuns(host),
  builder_choose: async (
    call,
    graph,
  ) => [
    said(call, await choose(graph, String(argsOf(call).output), who(call))),
  ],
  builder_supply: async (call, graph): Promise<Bundle[]> => {
    let output = await supply(
      graph,
      host.vocab,
      argsOf(call) as Supply,
      who(call),
      { ...options, withholds: call.withholds as Withholds | undefined },
    )
    return [said(call, output)]
  },
  builder_build: async (call, graph): Promise<Bundle[]> => {
    let ask = argsOf(call) as Ask
    if (ask.app || ask.space || ask.as) {
      if (!host.remote) {
        throw new CallError('config', 'This host has no remote door')
      }
      let { as, ...input } = ask
      return await host.remote('builder_build', input, {
        as,
        via: who(call)?.via,
      })
    }
    // A family is selected when the transcript runs. Exact names still
    // resolve against the store's model references before a build is written.
    if (ask.model && !options.modelSelectors?.includes(ask.model)) {
      let { model } = await resolveReferences(modelReference, ask, graph)
      ask = { ...ask, model: String(model) }
    }
    let withholds = call.withholds as Withholds | undefined
    let builds = await build(graph, host.vocab, ask, who(call), {
      stand: standing(host),
      ...options,
      withholds,
    })
    return [said(
      call,
      builds.length
        ? builds.join('\n')
        : `${ask.builder} has no matching bindings`,
    )]
  },
})
