// An attempt's session and what surrounds it: the fixture tools it is offered,
// the limit its model is held to, the conversation a case starts from, what
// the attempt came to, and a prompt-writing attempt over other attempts. The
// harness and the graph it runs on are handed in; ./behavior-run.ts and
// ./recall-run.ts hand the real ones.
import type { Host } from '@yaks/cli/host'
import { type Bundle, type Comp, type Eid, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { agent } from '@yaks/harness'
import {
  MODEL,
  type Model,
  ModelError,
  type Price,
  type Tool,
  weigh,
} from '@yaks/model'
import { and, eq, present, want } from '@yaks/query'
import {
  CONTENT,
  contextTools,
  ENTRY,
  said,
  statusOf,
  summarizing,
  textOf,
} from '@yaks/session'
import { CallError } from '@yaks/tools/errors'
import {
  type Action,
  type Behavior,
  type Compacts,
  EDIT,
  edited,
  judging,
  reply,
  rewritten,
  type Scoring,
  status,
  type Trace,
  yes,
} from './behavior.ts'
import { USER } from './recall.ts'
import { tokens as estimateTokens } from './mod.ts'
import type { Said } from './run.ts'

/** A case's request limit and reply size, where it sets none. */
export let REQUESTS = 6
export let TOKENS = 768

let comp = (b: Bundle, key: string) => (b[key] ?? {}) as Comp

type Entries = { entries: () => Promise<Bundle[]> }
type Run = (args: Action['args'], ctx?: Entries) => Promise<string>

/** What a prompt-writing attempt and the cases it is scored on are given. */
export type Writing = {
  instructions: string
  prompt: string
  spec: Behavior
  compacts?: Compacts
  /** tools the runner answers itself, beside the case's fixtures */
  more?: (Tool & { run: Run })[]
}

/** A case's tools, each answering from its fixtures. The case's next message
 * is given through `say` as the first call returns. */
export let stubbed = (
  spec: Behavior,
  say: (words: string) => Promise<void>,
): (Tool & { run: Run })[] => {
  let then = spec.then
  return spec.tools.map(({ fixtures, ...tool }) => ({
    ...tool,
    run: async (args: Action['args'], ctx?: Entries) => {
      let found = reply(fixtures, actionsOf(await ctx?.entries() ?? []), args)
      if (then) {
        let words = then
        then = undefined
        await say(words)
      }
      if (found == null) {
        throw new CallError('fixture', 'No fixture matches these arguments')
      }
      return found
    },
  }))
}

let late = (error: unknown): boolean =>
  error instanceof DOMException && error.name == 'TimeoutError'

/** Whether a model's failure may pass: one it says to ask again, or a plan
 * with no room now (`limit`), which says nothing of the case. */
export let mayPass = (error: unknown): error is ModelError =>
  error instanceof ModelError && (!!error.retry || error.code == 'limit')

/** A model held to a case's request limit, priced where its replies are not,
 * with what that came to in `held`. A failure that may pass (a spent plan
 * window, a provider short of capacity) is no result of the case: `passing`
 * keeps it, so the attempt is asked again later. A request that ran out of
 * time is asked once more first. A case that sets its own
 * limit is `measured` over that many responses: reaching it ends the attempt,
 * where the default's limit leaves it `incomplete`. */
export let limited = (
  o: { model: Model; spec: Behavior; price?: Price; signal?: AbortSignal },
): { model: Model; held: Held } => {
  let held: Held = { requests: 0, measured: false }
  let limit = o.spec.requests ?? REQUESTS
  let out = o.spec.output ?? TOKENS
  let model: Model = async (req) => {
    if (held.requests == limit) {
      if (o.spec.requests) held.measured = true
      else held.incomplete = 'request limit reached'
      throw new ModelError('behavior_limit', held.incomplete)
    }
    held.requests++
    let send = () =>
      o.model({
        ...req,
        tokens: out,
        // One request can hold the provider's own web searches, so none is cut
        // off before two minutes; a longer reply is given 15 ms a token.
        signal: AbortSignal.any([
          AbortSignal.timeout(Math.max(120_000, out * 15)),
          ...req.signal ? [req.signal] : [],
          ...o.signal ? [o.signal] : [],
        ]),
      })
    try {
      let reply = await send().catch((error) => {
        if (!late(error)) throw error
        return send()
      }).catch((error) => {
        if (!late(error)) throw error
        throw new ModelError(
          'transport',
          'the model did not answer in time',
          { after: 0 },
          undefined,
          { cause: error },
        )
      })
      return reply.cost == null && o.price && reply.usage
        ? { ...reply, cost: weigh(o.price, reply.usage), costReported: false }
        : reply
    } catch (error) {
      if (
        o.signal?.aborted ||
        error instanceof DOMException && error.name == 'AbortError'
      ) {
        let stopped = new ModelError('transport', 'the request was cancelled', {
          after: 0,
        })
        held.passing = stopped
        held.incomplete = stopped.message
        throw stopped
      }
      if (!(error instanceof ModelError)) {
        held.incomplete = String(error)
        throw error
      }
      held.incomplete = error.message
      if (mayPass(error)) held.passing = error
      throw new ModelError(error.code, error.message)
    }
  }
  return {
    model: Object.assign(model, { toolSearch: o.model.toolSearch }),
    held,
  }
}

export type Held = {
  requests: number
  measured: boolean
  incomplete?: string
  passing?: ModelError
}

/** The entries of a case's earlier conversation: each message as the named
 * person's where the case names one, with the replies it was given. */
export let seeded = (
  session: Eid,
  earlier: NonNullable<Behavior['earlier']>,
  by?: Eid,
): Bundle[] => {
  let entry = (body: string, more: Partial<Bundle>): Bundle => ({
    entity: { eid: mint() },
    [ENTRY]: { session },
    [CONTENT]: { body },
    ...more,
  })
  return earlier.flatMap(({ said, answered }) => [
    entry(said, { $actor: { ...by ? { by } : {}, via: session } }),
    ...answered.map((body) =>
      entry(body, { output: {}, $actor: { via: session } })
    ),
  ])
}

/** The calls a transcript's entries made, each ok where its result came back
 * with no refusal or exception. */
export let actionsOf = (entries: Bundle[]): Action[] => {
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

/** What an attempt came to, from its session's transcript and what
 * summarizing it spent. A failure that may pass is thrown, not scored. */
export let ended = (
  spec: Behavior,
  held: Held,
  entries: Bundle[],
  summaries: Bundle[] = [],
): Said => {
  if (held.passing) throw held.passing
  let paid = [...entries.filter((row) => row.usage), ...summaries]
  let asked = entries.filter((row) => row.usage)
  let phase = statusOf(entries)
  // The replies the case wrote in, which the attempt never said.
  let written = (spec.earlier ?? []).reduce((n, e) => n + e.answered.length, 0)
  let trace: Trace = {
    actions: actionsOf(entries),
    requests: held.requests,
    ...phase != 'settled' && !held.measured
      ? { incomplete: held.incomplete ?? phase }
      : {},
    ...spec.turns || spec.window
      ? {
        peak: Math.max(
          0,
          ...asked.map((b) => Number(comp(b, 'usage').input_tokens) || 0),
        ),
        ...spec.window ? { window: spec.window } : {},
        checkpoints: entries.filter((b) => b.checkpoint).length,
      }
      : {},
  }
  return {
    // What the session said, beside what it did: why an attempt that
    // called nothing passed nothing.
    reply: entries.filter(said).slice(written).map(textOf).join('\n\n'),
    trace,
    ...held.measured ? { cut: true } : {},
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
}

/** A judge: one question asked of a model, what it said and what that cost. */
export type Judge = (text: string) => Promise<{ said: string; cost?: number }>

/** An attempt with its case's judged checks answered: each question asked of
 * `judge` about this attempt alone, its output the case's status with the
 * checks no yes was given to, and every answer word for word under
 * `output.judged`. An attempt with no judged checks, or one cut short, is as
 * it was. */
export let judgedBy = async (
  spec: Behavior,
  prompt: string,
  end: Said,
  judge: Judge,
): Promise<Said> => {
  if (!spec.judged?.length || !end.trace || end.trace.incomplete) return end
  let did = { reply: end.reply, actions: end.trace.actions }
  let answers = await Promise.all(
    spec.judged.map(async ({ label, question }) => ({
      label,
      ...await judge(judging(prompt, did, question)),
    })),
  )
  let spent = answers.reduce((n, a) => n + (a.cost ?? 0), 0)
  return {
    ...end,
    output: {
      behavior: status(
        spec,
        end.trace,
        answers.filter((a) => !yes(a.said)).map((a) => a.label),
      ),
      judged: Object.fromEntries(answers.map((a) => [a.label, a.said])),
    },
    ...end.cost == null && !spent ? {} : { cost: (end.cost ?? 0) + spent },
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
export let rewriting = async <T extends Writing>(
  o: T & { scoring: Scoring[] },
  attempt: (o: T) => Promise<Said>,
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

type Harness = typeof agent

/** One session's settings, whatever it is asked. */
export type Sitting = {
  h: Parameters<Harness>[0]['h']
  model: Model
  provider: string
  name: string
  instructions: string
  tools: NonNullable<Parameters<Harness>[0]['tools']>
  compacts?: Compacts
}

// A session on the harness. Its context is kept by the harness alone unless
// the case says otherwise: a model that keeps its own is offered the tools
// for it, and then summarized by no checkpoint.
let sitting = (harness: Harness, o: Sitting) => {
  let compacts = o.compacts ?? 'harness'
  return harness({
    h: o.h,
    model: o.model,
    provider: o.provider,
    name: o.name,
    instructions: o.instructions,
    tools: [
      ...o.tools,
      ...compacts == 'harness' ? [] : contextTools(o.h.g),
    ],
    ...compacts == 'model' ? { compact: false } : {},
  })
}

/** How long one question's session may take before it counts as failed. */
let PATIENCE = 10 * 60_000

/** One question asked on `harness`, by the person whose history it is, so a
 * persona that weighs who is asking answers it: its session's transcript. */
export let questioned = async (
  harness: Harness,
  o: Sitting & { prompt: string; effort?: string },
): Promise<Bundle[]> => {
  let a = sitting(harness, o)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    let s = await a.start(o.prompt, {
      ...o.effort ? { effort: o.effort } : {},
      by: USER,
    })
    await Promise.race([
      a.idle(s),
      new Promise((_, no) => {
        timer = setTimeout(() => no(new Error('timed out')), PATIENCE)
      }),
    ])
    return await a.transcript(s)
  } finally {
    clearTimeout(timer)
    await a.close()
  }
}

/** What a behavior attempt runs on: a graph of its own, and the harness. */
export type Runs = {
  open: () => Promise<
    Pick<Host, 'graph' | 'fx' | 'vocab' | 'me'> & {
      close: () => unknown
    }
  >
  harness: Harness
}

export type Attempt = Writing & {
  model: Model
  provider: string
  name: string
  effort?: string
  signal?: AbortSignal
  price?: Price
}

/** One attempt at a behavior case: its session run to rest, and each of the
 * case's later turns after it. */
export let attempting = (runs: Runs) => async (o: Attempt): Promise<Said> => {
  let host = await runs.open()
  // Whose words the case's messages are, named as a person's are: without
  // one they come from an unknown sender, whom a persona may rightly refuse.
  let by = o.spec.by ? mint() : undefined
  if (by) {
    await host.graph.apply([{ entity: { eid: by }, doc: { title: o.spec.by } }])
  }
  let session: Promise<string> | undefined
  let a: ReturnType<Harness>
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
  a = sitting(runs.harness, {
    h: { g: host.graph, fx: host.fx, vocab: host.vocab, me: host.me },
    model,
    provider: o.provider,
    name: o.name,
    instructions: o.instructions,
    tools: [...tools, ...o.more ?? []],
    compacts: o.compacts,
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
