// The native harness runs fixture tools on a fresh in-memory graph for each
// attempt. Only the model provider is lent by the host.
import { compose, type Host } from '@yaks/cli/host'
import type { Bundle, Comp } from '@yaks/graph'
import { agent } from '@yaks/harness'
import { here, hosted } from '@yaks/harness/local'
import { ModelError, type Price, type Usage, weigh } from '@yaks/model'
import type { Behavior, Scoring } from './behavior.ts'
import {
  type Attempt,
  attempting,
  REQUESTS,
  rewriting,
  TOKENS,
} from './attempt.ts'
import { tokens as estimateTokens } from './mod.ts'
import type { Asking, Call, Said } from './run.ts'
import { coldReader } from '@yaks/copy'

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
  '@yaks/process',
  '@yaks/task',
  '@yaks/session',
  '@yaks/tools',
  '@yaks/model',
  '@yaks/context',
  '@yaks/persona',
  '@yaks/harness',
]

let comp = (b: Bundle, key: string) => (b[key] ?? {}) as Comp

export let attempt: (o: Attempt) => Promise<Said> = attempting({
  harness: agent,
  open: () =>
    compose(
      { db: ':memory:', plugins },
      ['graph'],
      undefined,
      { process: false },
    ),
})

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
