// The native harness runs fixture tools on a fresh in-memory graph for each
// attempt. Only the model provider is lent by the host.
import { compose, type Host } from '@yaks/cli/host'
import type { Bundle, Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { agent } from '@yaks/harness'
import { here, hosted } from '@yaks/harness/local'
import {
  accountHome,
  type Model,
  ModelError,
  type Price,
  type Usage,
  weigh,
} from '@yaks/model'
import * as system from '@yaks/process/system'
import { line } from '@yaks/query'
import { nameOf, offeredTo, type Signed } from '@yaks/session/accounts'
import type { Behavior, Scoring } from './behavior.ts'
import {
  type Attempt,
  attempting,
  type Judge,
  judgedBy,
  mayPass,
  REQUESTS,
  rewriting,
  TOKENS,
} from './attempt.ts'
import { tokens as estimateTokens } from './mod.ts'
import type { Asking, Call, Said } from './run.ts'
import { CallError } from '@yaks/tools/errors'
import { coldReader } from '@yaks/copy'

/** The cheap model that reads a built app's words cold (@yaks/copy
 * `coldReader`), one call per app, and the host provider it is asked on. */
export let COLD = { provider: 'claude', model: 'claude-haiku-5-5' }

/** The model that answers a case's judged questions about one attempt, the
 * same for every variant, and the host provider it is asked on. */
export let JUDGE = { provider: 'claude', model: 'claude-sonnet-5-6' }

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

/** A model that asks only on the account in `home`. Each request is signed
 * again, and where that account has no room the request fails as one that may
 * pass, so its attempt stays owed and never moves to another account. Work a
 * person waits on (`realtime`) goes on there over its weekly pace. */
export let pinned = (
  model: Model,
  home: string,
  sign: () => Promise<Signed>,
  realtime = false,
): Model =>
  Object.assign(async (req: Parameters<Model>[0]) => {
    let signed = await sign()
    if (
      signed.spent || signed.over && !realtime || signed.home != home
    ) {
      throw new ModelError(
        'limit',
        `${home} has no room${signed.spent ? `: ${signed.spent}` : ''}`,
        {},
      )
    }
    return await model({ ...req, account: home })
  }, { toolSearch: model.toolSearch })

/** A model a person waits on: each request is signed by `sign`, which finds
 * room over weekly pace, and asked on the plan's own transport (`plan`), which
 * spends no credits. Where `sign` names no account, `model` is asked as it
 * is. */
export let waited = (
  model: Model,
  plan: Model,
  sign: () => Promise<Signed>,
): Model =>
  Object.assign(async (req: Parameters<Model>[0]) => {
    let { spent, home } = await sign()
    if (spent) throw new ModelError('limit', spent, {})
    return await (home ? plan({ ...req, account: home }) : model(req))
  }, { toolSearch: plan.toolSearch })

/** The model `provider` lends, asked only on `account` (its directory's name)
 * where one is named, and over weekly pace where a person waits on it
 * (`realtime`). */
export let lentOn = async (
  host: Host,
  lent: Awaited<ReturnType<typeof here>>['lent'],
  provider: string,
  name: string,
  account?: string,
  realtime = false,
): Promise<Model | undefined> => {
  let model = lent.providers?.[provider]
  if (!model || !account && !realtime) return model
  let subscription = model.subscription
  if (!account) {
    if (!subscription || !lent.account) return model
    let using = {
      provider: identityEid('provider', [provider]),
      model: name,
      realtime,
    }
    return waited(model, subscription.model, () => lent.account!(using))
  }
  if (!subscription) {
    throw new CallError(
      'account',
      `${provider} offers no subscription transport`,
    )
  }
  let rows = await offeredTo(
    host.graph,
    subscription.plan,
    undefined,
    accountHome('codex', system.env.get),
  )
  let row = rows.find((b) => nameOf(b) == account)
  if (!row || !lent.account) {
    throw new CallError(
      'account',
      `${provider} offers runs no account ${account}. It offers: ${
        rows.map(nameOf).join(', ') || 'none'
      }`,
    )
  }
  let using = {
    provider: comp(row, 'account').provider,
    model: name,
    account: row.entity.eid,
    ...realtime ? { realtime } : {},
  }
  return pinned(
    subscription.model,
    String(comp(row, 'account').home),
    () => lent.account!(using),
    realtime,
  )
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
  opts: { account?: string; realtime?: boolean } = {},
): Asking & { close: () => Promise<void> } => {
  let providers: ReturnType<typeof here> | undefined
  let modelOf = async (provider: string, name: string) =>
    await lentOn(
      host,
      (await (providers ??= here(hosted(host)))).lent,
      provider,
      name,
      opts.account,
      opts.realtime,
    )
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
          let model = await modelOf(COLD.provider, COLD.model)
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
      let model = await modelOf(provider, name)
      if (!model || !m) {
        return { stop: `no configured model ${provider}/${name}` }
      }
      let { scoring, ...behavior } = call.behavior
      // A case's judged questions, each asked once about this attempt alone.
      let judge: Judge = async (text) => {
        let asked = await modelOf(JUDGE.provider, JUDGE.model)
        if (!asked) throw new Error(`no configured provider ${JUDGE.provider}`)
        let [row] = await host.graph.read(
          line`.model.name=${JUDGE.model} .limit=1 .fields=price`,
        )
        let reply = await asked({
          model: JUDGE.model,
          items: [{ kind: 'user', text }],
          tools: [],
          tokens: 256,
          signal: host.stopping,
        })
        let price = priceOf(row)
        return {
          said: reply.items.flatMap((i) =>
            i.kind == 'assistant' ? [i.text] : []
          ).join('\n'),
          cost: reply.cost ??
            (price && reply.usage ? weigh(price, reply.usage) : undefined),
        }
      }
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
        }).then((end) => judgedBy(behavior.spec, call.text, end, judge))
        .catch((error) => {
          if (mayPass(error)) {
            return { stop: `${provider}/${name}: ${error.message}` }
          }
          throw error
        })
    },
  }
}
