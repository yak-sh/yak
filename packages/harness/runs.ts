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

import type { Bundle, Comp, Eid } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import type { Runs } from '@yaks/graph/tools'
import type { Host } from '@yaks/host'

import { MODEL, PROVIDER, windows } from '@yaks/model'
import { WORK, type Work } from '@yaks/model/route'
import { bakeoff, told } from '@yaks/session/bakeoff'
import { begin } from './agent.ts'
import {
  defaultOffering,
  defaultUsing,
  pin,
  routing,
  usingFor,
} from '@yaks/session/default'
import { usingNamed } from '@yaks/session/using'
import { settled } from '@yaks/session/reply'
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
