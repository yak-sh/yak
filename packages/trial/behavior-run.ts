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
import {
  CONTENT,
  contextTools,
  ENTRY,
  said,
  statusOf,
  summarizing,
  textOf,
} from '@yaks/session'
import { identityEid } from '@yaks/graph/identity'
import { CallError } from '@yaks/tools/errors'
import {
  type Action,
  type Behavior,
  type Compacts,
  EDIT,
  edited,
  reply,
  rewritten,
  type Scoring,
  status,
  type Trace,
} from './behavior.ts'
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

let REQUESTS = 6
let tokens = 768

let comp = (b: Bundle, key: string) => (b[key] ?? {}) as Comp

let actionsOf = (entries: Bundle[]): Action[] => {
  let results = new Map(
    entries.filter((b) => b.result).map((b) => [comp(b, 'result').call, b]),
  )
  return entries.filter((b) => b.call).map((b) => {
    let { name, args } = comp(b, 'call')
    let result = results.get(b.entity.eid)
    return {
      name: String(name),
      args: (args ?? {}) as Action['args'],
      ok: !!result && !result.refusal && !result.exception,
    }
  })
}

let sum = (rows: Bundle[], of: string, key: string): number | undefined => {
  let amounts = rows.map((row) => comp(row, of)[key])
    .filter((n): n is number => typeof n == 'number')
  return amounts.length ? amounts.reduce((a, b) => a + b, 0) : undefined
}

type Run = (
  args: Action['args'],
  ctx?: { entries: () => Promise<Bundle[]> },
) => Promise<string>

type Attempt = {
  model: Model
  provider: string
  name: string
  effort?: string
  instructions: string
  prompt: string
  spec: Behavior
  signal?: AbortSignal
  price?: Price
  compacts?: Compacts
  /** tools the runner answers itself, beside the case's fixtures */
  more?: (Omit<Behavior['tools'][number], 'fixtures'> & { run: Run })[]
}

export let attempt = async (o: Attempt): Promise<Said> => {
  let host = await compose(
    { db: ':memory:', plugins },
    ['graph'],
    undefined,
    { process: false },
  )
  let count = 0
  let limit = o.spec.requests ?? REQUESTS
  let out = o.spec.output ?? tokens
  let incomplete: string | undefined
  // A failure that may pass (a spent plan window, a provider short of
  // capacity) is no result of the case: the attempt is asked again later.
  let passing: ModelError | undefined
  // A case that sets its own limit is measured over that many responses:
  // reaching it ends the attempt, where the default's limit cuts it short.
  let measured = false
  // The case's next message, given after the first tool call returns.
  let then = o.spec.then
  // Whose words the case's messages are, named as a person's are: without
  // one they come from an unknown sender, whom a persona may rightly refuse.
  let by = o.spec.by ? mint() : undefined
  if (by) {
    await host.graph.apply([{ entity: { eid: by }, doc: { title: o.spec.by } }])
  }
  let session: Promise<string> | undefined
  let a: ReturnType<typeof agent>
  let tools = o.spec.tools.map(({ fixtures, ...tool }) => ({
    ...tool,
    run: async (
      args: Action['args'],
      ctx?: { entries: () => Promise<Bundle[]> },
    ) => {
      let found = reply(fixtures, actionsOf(await ctx?.entries() ?? []), args)
      if (then) {
        let words = then
        then = undefined
        await a.send(await session!, words, by)
      }
      if (found == null) {
        throw new CallError('fixture', 'No fixture matches these arguments')
      }
      return found
    },
  }))
  let model: Model = async (req) => {
    if (count == limit) {
      if (o.spec.requests) measured = true
      else incomplete = 'request limit reached'
      throw new ModelError('behavior_limit', incomplete)
    }
    count++
    try {
      let reply = await o.model({
        ...req,
        tokens: out,
        // A longer reply is given longer to arrive, at 15 ms a token.
        signal: AbortSignal.any([
          AbortSignal.timeout(Math.max(30_000, out * 15)),
          ...req.signal ? [req.signal] : [],
          ...o.signal ? [o.signal] : [],
        ]),
      })
      return reply.cost == null && o.price && reply.usage
        ? { ...reply, cost: weigh(o.price, reply.usage), costReported: false }
        : reply
    } catch (error) {
      if (!(error instanceof ModelError)) {
        incomplete = String(error)
        throw error
      }
      incomplete = error.message
      if (error.retry) passing = error
      throw new ModelError(error.code, error.message)
    }
  }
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
  // The replies the case wrote in, which the attempt never said.
  let seeded = earlier.reduce((n, { answered }) => n + answered.length, 0)
  let begun = async () => {
    if (!earlier.length) {
      return await a.start(o.prompt, { effort: o.effort, by })
    }
    let s = await a.start('', { effort: o.effort, by })
    let entry = (body: string, more: Partial<Bundle>): Bundle => ({
      entity: { eid: mint() },
      [ENTRY]: { session: s },
      [CONTENT]: { body },
      ...more,
    })
    for (let { said, answered } of earlier) {
      await host.graph.apply([
        entry(said, { $actor: { ...by ? { by } : {}, via: s } }),
        ...answered.map((body) =>
          entry(body, { output: {}, $actor: { via: s } })
        ),
      ])
    }
    await a.send(s, o.prompt, by)
    return s
  }
  try {
    session = begun()
    let s = await session
    await a.idle(s)
    for (let words of o.spec.turns ?? []) {
      if (incomplete || measured) break
      await a.send(s, words, by)
      await a.idle(s)
    }
    let entries = await a.transcript(s)
    // What it spent, with what summarizing it spent in its own conversation.
    let paid = [
      ...entries.filter((row) => row.usage),
      ...await host.graph.read(and(
        eq('entry.session', summarizing(s)),
        present('usage'),
        want('usage'),
        want('cost'),
      )),
    ]
    if (passing) throw passing
    let asked = entries.filter((row) => row.usage)
    let phase = statusOf(entries)
    let trace: Trace = {
      actions: actionsOf(entries),
      requests: count,
      ...phase != 'settled' && !measured
        ? { incomplete: incomplete ?? phase }
        : {},
      ...o.spec.turns || o.spec.window
        ? {
          peak: Math.max(
            0,
            ...asked.map((b) => Number(comp(b, 'usage').input_tokens) || 0),
          ),
          ...o.spec.window ? { window: o.spec.window } : {},
          checkpoints: entries.filter((b) => b.checkpoint).length,
        }
        : {},
    }
    return {
      // What the session said, beside what it did: why an attempt that
      // called nothing passed nothing.
      reply: entries.filter(said).slice(seeded).map(textOf).join('\n\n'),
      trace,
      usage: Object.fromEntries(
        ['input_tokens', 'output_tokens', 'cached_tokens'].flatMap((key) => {
          let value = sum(paid, 'usage', key)
          return value == null ? [] : [[key, value]]
        }),
      ),
      cost: sum(paid, 'cost', 'dollars'),
      reported: paid.length > 0 &&
        paid.every((b) => comp(b, 'cost').reported === true),
    }
  } finally {
    await a.close()
    await host.close()
  }
}

// The tool a prompt-writing attempt edits the persona it was handed with,
// each edit made over the ones before it that succeeded.
let editing = (persona: string) => ({
  name: EDIT,
  description:
    'Replace one passage of the persona: `old` exactly as it stands, found once in the persona, with `new` (empty to delete it).',
  parameters: {
    type: 'object',
    properties: { old: { type: 'string' }, new: { type: 'string' } },
    required: ['old', 'new'],
    additionalProperties: false,
  },
  run: async (
    args: Action['args'],
    ctx?: { entries: () => Promise<Bundle[]> },
  ) => {
    let text = edited(
      rewritten(persona, actionsOf(await ctx?.entries() ?? [])),
      {
        old: String(args.old ?? ''),
        new: String(args.new ?? ''),
      },
    )
    if (text == null) {
      throw new CallError(
        EDIT,
        '`old` must appear in the persona exactly once',
      )
    }
    let [now, was] = [estimateTokens(text), estimateTokens(persona)]
    return Promise.resolve(
      `Edited. The persona is ${now} tokens, ${now > was ? '+' : ''}${
        now - was
      } from the ${was} you were handed.`,
    )
  },
})

/**
 * A prompt-writing attempt: the case's message, a transcript of an agent
 * going wrong, with the persona that agent wore, which the attempt edits
 * with {@link EDIT}. The persona it leaves is then the instructions of each
 * case it is scored on, and the attempt comes to how many of them pass and
 * the persona's size in tokens, beside the size of the one it was handed.
 */
export let rewriting = async (
  o: Attempt & { scoring: Scoring[] },
): Promise<Said> => {
  let { persona } = o.spec.rewrite!
  let wrote = await attempt({
    ...o,
    prompt: `${o.prompt}\n\n<persona>\n${persona}\n</persona>`,
    more: [editing(persona)],
  })
  let text = rewritten(persona, wrote.trace?.actions ?? [])
  let scored = await Promise.all(o.scoring.map((c) =>
    attempt({
      ...o,
      instructions: text,
      prompt: c.text,
      spec: c.spec,
      compacts: undefined,
    })
  ))
  let said = o.scoring.map((c, at) => {
    let trace = scored[at].trace
    return [c.key, trace ? status(c.spec, trace) : 'incomplete'] as const
  })
  let part = (held: boolean) => {
    let cases = Object.fromEntries(
      said.filter((_, at) => !!o.scoring[at].held == held),
    )
    return {
      passed: Object.values(cases).filter((s) => s == 'pass').length,
      total: Object.keys(cases).length,
      cases,
    }
  }
  let [shown, held] = [part(false), part(true)]
  let all = [wrote, ...scored]
  let total = (key: string) => {
    let ns = all.map((s) => s.usage?.[key]).filter((n) => n != null)
    return ns.length ? ns.reduce((a: number, n) => a + Number(n), 0) : undefined
  }
  let costs = all.map((s) => s.cost).filter((n) => n != null)
  return {
    reply: wrote.reply,
    trace: wrote.trace,
    usage: Object.fromEntries(
      ['input_tokens', 'output_tokens', 'cached_tokens'].flatMap((key) => {
        let value = total(key)
        return value == null ? [] : [[key, value]]
      }),
    ),
    cost: costs.length ? costs.reduce((a, n) => a + n!, 0) : undefined,
    reported: all.every((s) => s.reported),
    output: {
      passed: shown.passed,
      total: shown.total,
      tokens: estimateTokens(text),
      was: estimateTokens(persona),
      cases: shown.cases,
      ...held.total ? { held } : {},
    },
  }
}

// The most one attempt's session can use: each request carrying the opening
// and every reply before it at its largest.
let most = (instructions: string, text: string, spec: Behavior): Usage => {
  let requests = spec.requests ?? REQUESTS
  let out = spec.output ?? tokens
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
      return await (behavior.spec.rewrite ? rewriting : attempt)({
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
