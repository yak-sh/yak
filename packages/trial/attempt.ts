// What a behavior attempt does beside running the harness: the fixture tools
// it is offered, the limit its model is held to, the conversation a case
// starts from, what the attempt came to, and a prompt-writing attempt over
// other attempts. All of it takes its inputs in memory; ./behavior-run.ts
// runs the session.
import { type Bundle, type Comp, type Eid, mint } from '@yaks/graph'
import {
  type Model,
  ModelError,
  type Price,
  type Tool,
  weigh,
} from '@yaks/model'
import { CONTENT, ENTRY, said, statusOf, textOf } from '@yaks/session'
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

/** A model held to a case's request limit, priced where its replies are not,
 * with what that came to in `held`. A failure that may pass (a spent plan
 * window, a provider short of capacity) is no result of the case: `passing`
 * keeps it, so the attempt is asked again later. A case that sets its own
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
        held.incomplete = String(error)
        throw error
      }
      held.incomplete = error.message
      if (error.retry) held.passing = error
      throw new ModelError(error.code, error.message)
    }
  }
  return { model, held }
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
