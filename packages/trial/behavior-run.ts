// The native harness runs fixture tools on a fresh in-memory graph for each
// attempt. Only the model provider is lent by the host.
import { compose, type Host } from '@yaks/cli/host'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { agent } from '@yaks/harness'
import { here, hosted } from '@yaks/harness/local'
import {
  MODEL,
  type Model,
  ModelError,
  type Price,
  type Usage,
  weigh,
} from '@yaks/model'
import { contextTools, summarizing } from '@yaks/session'
import { identityEid } from '@yaks/graph/identity'
import type { Behavior, Scoring } from './behavior.ts'
import {
  ended,
  limited,
  REQUESTS,
  rewriting,
  seeded,
  stubbed,
  TOKENS,
  type Writing,
} from './attempt.ts'
import { tokens as estimateTokens } from './mod.ts'
import type { Asking, Call, Said } from './run.ts'
import { coldReader } from '@yaks/copy'
import { and, eq, present, want } from '@yaks/query'

/** The cheap model that reads a built app's words cold (@yaks/copy
 * `coldReader`), one call per app, and the host provider it is asked on. */
export let COLD = { provider: 'claude', model: 'claude-haiku-5-5' }

let plugins = [
  '@yaks/kernel',
  '@yaks/provenance',
  '@yaks/id',
  '@yaks/key',
  '@yaks/edge',
  '@yaks/blob',
  '@yaks/doc',
  '@yaks/effects',
  '@yaks/task',
  '@yaks/session',
  '@yaks/tools',
  '@yaks/model',
  '@yaks/context',
  '@yaks/persona',
  '@yaks/harness',
]

let comp = (b: Bundle, key: string) => (b[key] ?? {}) as Comp

type Attempt = Writing & {
  model: Model
  provider: string
  name: string
  effort?: string
  signal?: AbortSignal
  price?: Price
}

export let attempt = async (o: Attempt): Promise<Said> => {
  let host = await compose(
    { db: ':memory:', plugins },
    ['graph'],
    undefined,
    { process: false },
  )
  // Whose words the case's messages are, named as a person's are: without
  // one they come from an unknown sender, whom a persona may rightly refuse.
  let by = o.spec.by ? mint() : undefined
  if (by) {
    await host.graph.apply([{ entity: { eid: by }, doc: { title: o.spec.by } }])
  }
  let session: Promise<string> | undefined
  let a: ReturnType<typeof agent>
  let tools = stubbed(o.spec, async (words) => {
    await a.send(await session!, words, by)
  })
  let out = o.spec.output ?? TOKENS
  let { model, held } = limited(o)
  // A window set by hand stands over the catalog's (@yaks/model `windows`),
  // beside the longest reply an attempt asks for, which is where the harness
  // summarizes under it.
  if (o.spec.window) {
    await host.graph.apply([{
      entity: { eid: identityEid(MODEL, [o.name]) },
      [MODEL]: { name: o.name, context: o.spec.window, output: out },
    }])
  }
  let compacts = o.compacts ?? 'harness'
  let own = compacts == 'harness' ? [] : contextTools(host.graph)
  a = agent({
    h: { g: host.graph, fx: host.fx, vocab: host.vocab, me: host.me },
    model,
    provider: o.provider,
    name: o.name,
    instructions: o.instructions,
    tools: [...tools, ...o.more ?? [], ...own],
    ...compacts == 'model' ? { compact: false } : {},
  })
  // The conversation so far: a session holding its model until the case's
  // message, with each earlier message and its replies already in it.
  let earlier = o.spec.earlier ?? []
  let begun = async () => {
    if (!earlier.length) {
      return await a.start(o.prompt, { effort: o.effort, by })
    }
    let s = await a.start('', { effort: o.effort, by })
    await host.graph.apply(seeded(s, earlier, by))
    await a.send(s, o.prompt, by)
    return s
  }
  try {
    session = begun()
    let s = await session
    await a.idle(s)
    for (let words of o.spec.turns ?? []) {
      if (held.incomplete || held.measured) break
      await a.send(s, words, by)
      await a.idle(s)
    }
    let entries = await a.transcript(s)
    // What summarizing it spent is in its own conversation.
    let summaries = await host.graph.read(and(
      eq('entry.session', summarizing(s)),
      present('usage'),
      want('usage'),
      want('cost'),
    ))
    return ended(o.spec, held, entries, summaries)
  } finally {
    await a.close()
    await host.close()
  }
}

// The most one attempt's session can use: each request carrying the opening
// and every reply before it at its largest.
let most = (instructions: string, text: string, spec: Behavior): Usage => {
  let requests = spec.requests ?? REQUESTS
  let out = spec.output ?? TOKENS
  let offered = spec.tools.map(({ fixtures: _fixtures, ...tool }) => tool)
  let opening = estimateTokens(
    instructions + text + (spec.then ?? '') + (spec.turns ?? []).join('') +
      JSON.stringify(spec.earlier ?? []) + JSON.stringify(offered),
  )
  let largest = Math.max(
    0,
    ...spec.tools.flatMap((tool) =>
      tool.fixtures.map(({ reply }) => estimateTokens(reply))
    ),
  )
  return {
    input_tokens: requests * (opening + (requests - 1) * (out + largest)),
    output_tokens: requests * out,
  }
}

export let fixtureAsking = (
  host: Host,
): Asking & { close: () => Promise<void> } => {
  let providers: ReturnType<typeof here> | undefined
  let modelRow = async (call: Call) =>
    (await host.graph.get([String(call.using.model)], ['model', 'price']))[0]
  let priceOf = (row?: Bundle) => row?.price as Price | undefined
  return {
    quote: async (call) => {
      if (!call.behavior) return
      let price = priceOf(await modelRow(call))
      if (!price) return
      let { instructions, spec, scoring } = call.behavior
      // A prompt-writing attempt is its own session over the persona it is
      // handed, then each case it is scored on, worn with that persona.
      let persona = spec.rewrite?.persona ?? ''
      return [
        weigh(price, most(instructions, call.text + persona, spec)),
        ...(scoring ?? []).map((c) =>
          weigh(price, most(persona, c.text, c.spec))
        ),
      ].reduce((a, n) => a + n, 0)
    },
    close: async () =>
      await (await providers?.catch(() => undefined))?.lent.release?.(),
    cold: {
      model: COLD.model,
      read: (page) =>
        coldReader(async (instructions, text) => {
          let { lent } = await (providers ??= here(hosted(host)))
          let model = lent.providers?.[COLD.provider]
          if (!model) throw new Error(`no configured provider ${COLD.provider}`)
          let reply = await model({
            model: COLD.model,
            instructions,
            items: [{ kind: 'user', text }],
            tools: [],
            tokens: 1024,
            signal: host.stopping,
          })
          return reply.items.flatMap((i) =>
            i.kind == 'assistant' ? [i.text] : []
          ).join('\n')
        })(page).catch((error) => {
          host.report?.(error, { tags: { cold_read: COLD.model } })
          throw error
        }),
    },
    ask: async (call) => {
      if (!call.behavior) return { stop: 'expected a behavior case' }
      let [[p], m] = await Promise.all([
        host.graph.get([String(call.using.provider)], ['provider']),
        modelRow(call),
      ])
      let provider = String(p && comp(p, 'provider').name)
      let name = String(m && comp(m, 'model').name)
      let { lent } = await (providers ??= here(hosted(host)))
      let model = lent.providers?.[provider]
      if (!model || !m) {
        return { stop: `no configured model ${provider}/${name}` }
      }
      let { scoring, ...behavior } = call.behavior
      // A failure that may pass ends the run and leaves the call owed: the
      // next run asks it again rather than scoring it.
      return await (behavior.spec.rewrite
        ? (o: Attempt & { scoring: Scoring[] }) => rewriting(o, attempt)
        : attempt)({
          ...behavior,
          scoring: scoring ?? [],
          model,
          provider,
          name,
          price: priceOf(m),
          effort: call.using.effort as string | undefined,
          compacts: call.behavior.compacts,
          prompt: call.text,
          signal: host.stopping,
        }).catch((error) => {
          if (error instanceof ModelError && error.retry) {
            return { stop: `${provider}/${name}: ${error.message}` }
          }
          throw error
        })
    },
  }
}
