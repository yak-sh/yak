import { type Part, stagesOf, type Turn, turnRows } from './operator-timing.ts'
import { minted } from '@yaks/graph/identity'
import { inputOf } from '@yaks/session/intake'
import type { Bundle, Comp } from '@yaks/graph'
import type { Model, Reply } from '@yaks/model'
import { QUEUED } from '@yaks/tracker/report'
import { boundedEnv } from '@yaks/workerd/bounded-env'
import { background, caught } from '@yaks/workerd/defects'
import {
  ambient,
  since,
  spansOf,
  type Tally,
  tallying,
  traced,
  tracing,
} from '@yaks/workerd/hops'
type Called = { id: string; name: string; at: number; ms: number }

export type Timing = {
  ENVIRONMENT?: string
  CF_VERSION_METADATA?: { id: string }
  ERRORS?: { send(rows: Bundle[]): Promise<void> }
}

export let recording = (env: Timing): boolean =>
  !!env.ERRORS && env.ENVIRONMENT != 'staging'

// The stages each tool run reported (agent.ts `running`), by its call, until
// the turn part for that call takes them (`stagedFor`). A call whose part is
// never recorded drops out once the oldest are more than STAGED.
let staged = new Map<string, string>()
let STAGED = 256

export let toolStaged = (call: string, header: string): void => {
  let stages = stagesOf(header)
  if (!stages) return
  staged.delete(call)
  staged.set(call, stages)
  for (let old of staged.keys()) {
    if (staged.size <= STAGED) break
    staged.delete(old)
  }
}

export let stagedFor = (call: string): string | undefined => {
  let stages = staged.get(call)
  staged.delete(call)
  return stages
}

// The nested calls each code_mode run made (@yaks/connector/code-tools), by its call,
// until the turn part for that call takes them (`calledFor`), as `staged`.
let called = new Map<string, Called[]>()

export let toolCalled = (call: string, nested: Called[]): void => {
  called.delete(call)
  called.set(call, nested)
  for (let old of called.keys()) {
    if (called.size <= STAGED) break
    called.delete(old)
  }
}

/** The nested calls a run made, as turn parts of their own: each on its
 * tool's budget, with the stages its run named and the waits its step made
 * while it ran (`waitedSince`). A nested call in this Worker reports no
 * Server-Timing, so without those a slow one said nothing of where its time
 * went (bug e9185374: eighteen graph_shows a script ran at once, slow on one
 * directory read a deploy reset). Calls run at once share their step's
 * waits, so each names the waits made in its span. */
export let calledFor = (
  call: string,
  tally: Tally | undefined = ambient(),
): Part[] => {
  let nested = called.get(call) ?? []
  called.delete(call)
  return nested.map(({ id, name, at, ms }) => {
    let stages = [stagedFor(id), waitedSince(at, tally, at + ms)]
      .filter(Boolean).join(', ') || undefined
    return {
      phase: 'tool',
      name,
      at,
      ms,
      key: `tool|${id}|${at}`,
      ...stages ? { stages } : {},
    }
  })
}

/** The waits a tool run that began at `at` made on its step's tally
 * (lib/hops.ts `elapsed`), as its turn part's stages: each wait's total, and
 * what the longest of them asked. A run in this Worker reports no
 * Server-Timing, so these are what say where a slow one's time went. */
export let waitedSince = (
  at: number,
  tally: Tally | undefined = ambient(),
  until: number = Infinity,
): string | undefined => {
  let ms = tally && since(tally)
  if (!tally || ms == null) return
  let begun = Date.now() - ms
  let waits = new Map<string, { ms: number; most: number; what?: string }>()
  for (let [name, from, took, what] of spansOf(tally)) {
    if (begun + from < at || begun + from + took > until) continue
    let wait = waits.get(name) ?? { ms: 0, most: -1 }
    wait.ms += took
    if (took > wait.most) Object.assign(wait, { most: took, what })
    waits.set(name, wait)
  }
  return stagesOf(
    [...waits].map(([name, { ms, what }]) =>
      `${name};dur=${ms}${what ? `;desc="${described(what)}"` : ''}`
    ).join(', '),
  )
}

/** Where a part that began at `at` spent its time, as its stages: what it
 * waited on (`waitedSince`), then each stage its step's tally reached in it
 * (lib/hops.ts `reached`), `at_<stage>` with its ms from `at`. A part with
 * no wait of its own to name, such as a turn's context, says by these which
 * of its steps it was in when it was slow. */
export let stagedSince = (
  at: number,
  tally: Tally | undefined = ambient(),
  until: number = Infinity,
): string | undefined => {
  let ms = tally && since(tally)
  if (!tally || ms == null) return
  let begun = Date.now() - ms
  let marks = [...tally]
    .filter(([name]) => name.startsWith('at_'))
    .map(([name, from]) => [name, Math.round(begun + from - at)] as const)
    .filter(([, from]) => from >= 0 && at + from <= until)
    .sort(([, a], [, b]) => a - b)
    .map(([name, from]) => `${name};dur=${from}`)
  return [waitedSince(at, tally, until), ...marks]
    .filter(Boolean).join(', ') || undefined
}

/** `work`, run where its waits are traced: on the tally it runs on, or a
 * fresh one where it runs on none; and the stages it passed
 * (`stagedSince`). */
export let timed = async <T>(
  work: () => Promise<T>,
): Promise<{ value: T; stages?: string }> => {
  let at = Date.now()
  let tally = ambient()
  let run = async () => {
    let value = await work()
    return { value, stages: stagedSince(at) }
  }
  if (tally) return tracing(tally), await run()
  let own: Tally = new Map()
  traced(own)
  return await tallying(own, run)
}

// A description stays inside its quotes; its commas stay, since stagesOf
// splits only between entries, so a query listing eids reads as it was sent.
let described = (what: string) => what.replace(/["\\]/g, ' ').slice(0, 120)

// The most bundles the tracker takes in one message (tracker hosted/queue.ts).
let BUNDLES = 100

// `rows` in as few queue messages as hold them.
let messages = (rows: Bundle[]): Bundle[][] => {
  let out: Bundle[][] = [], size = 0
  for (let row of rows) {
    let bytes = new TextEncoder().encode(JSON.stringify(row)).length + 1
    let last = out.at(-1)
    if (!last || last.length == BUNDLES || size + bytes > QUEUED - 2) {
      out.push([row])
      size = bytes
    } else {
      last.push(row)
      size += bytes
    }
  }
  return out
}

/** Records the parts of several turns, together: a step can serve several, and
 * each send takes one of the few connections its request has. */
export let recordTurns = (
  env: Timing,
  measured: [turn: Turn, parts: Part[]][],
): void => {
  if (!recording(env)) return
  // A slow step is one occurrence however many turns it served (`turnRows`).
  let rows = new Map<string, Bundle>()
  for (let [turn, parts] of measured) {
    for (let part of parts) {
      for (let row of turnRows(turn, part, env.CF_VERSION_METADATA?.id)) {
        if (!rows.has(row.entity.eid)) rows.set(row.entity.eid, row)
      }
    }
  }
  let { ERRORS } = boundedEnv(env)
  for (let message of messages([...rows.values()])) {
    background(
      ERRORS!.send(message).catch((error) =>
        caught(error, { request: 'operator turn timing' })
      ),
    )
  }
}

export let recordTurn = (env: Timing, turn: Turn, ...parts: Part[]): void =>
  recordTurns(env, [[turn, parts]])

export let partOf = (
  row: Bundle | undefined,
  space?: string,
  session?: string,
): Turn | undefined => {
  // An item that did not name its input is only what the words are about.
  let item = (row?.intake as Comp | undefined)?.item
  let turn = typeof item == 'string' && inputOf(item) == row!.entity.eid
    ? item
    : row?.entity.eid
  return typeof turn == 'string' && minted(turn)
    ? { turn, space, session }
    : undefined
}

export let turnAt = (row: Bundle): number =>
  Date.parse(String((row.created as Comp | undefined)?.at ?? ''))

/** Records the end of each turn in `ended`, given when it began. */
export let turnsEnded = (
  env: Timing,
  ended: [turn: Turn, at: number][],
  end: number = Date.now(),
): void =>
  recordTurns(
    env,
    ended.filter(([, at]) => Number.isFinite(at)).map(([turn, at]) => [
      turn,
      [{ phase: 'turn end', at, ms: Math.max(0, end - at) }],
    ]),
  )

type Step = { turns: Turn[]; at: number }
let steps = new WeakMap<object, Step>()

export let modelStarting = (turns: Turn[], at: number): void => {
  let tally = ambient()
  if (tally && turns.length) steps.set(tally, { turns, at })
}

let tokensOf = (reply: Reply | undefined): Pick<
  Part,
  'cache' | 'cached' | 'uncached'
> => {
  let input = reply?.usage?.input_tokens
  let cached = reply?.usage?.cached_tokens
  return {
    ...cached == null ? {} : { cached, cache: cached > 0 ? 'warm' : 'cold' },
    ...input == null || cached == null ? {} : {
      uncached: Math.max(0, input - cached),
    },
  }
}

let prepared = (
  tally: Tally,
  phase: string,
  from: string,
  to: string,
): Part[] => {
  let start = tally.get('at_' + from), end = tally.get('at_' + to)
  let elapsed = since(tally)
  if (start == null || end == null || elapsed == null || end < start) return []
  return [{ phase, at: Date.now() - elapsed + start, ms: end - start }]
}

// Measure at the provider boundary, before the accounting wrapper settles.
export let measuredModel = (
  env: Timing,
  base: Model,
  provider: string,
): Model =>
  Object.assign(async (req: Parameters<Model>[0]) => {
    let tally = ambient()
    let step = tally && steps.get(tally)
    if (!step || !req.call) return await base(req)
    let started = Date.now(), sent: number | undefined
    let first: number | undefined, firstText: number | undefined
    let last: number | undefined
    let reply: Reply | undefined
    let acknowledgment: { at: number; ms: number } | undefined
    let calls: Part[] = []
    let mark = () => first ??= Date.now()
    try {
      return reply = await base({
        ...req,
        onSubmit: async () => {
          await req.onSubmit?.()
          sent = Date.now()
        },
        onAck: req.onAck && (async (evidence) => {
          let at = Date.now()
          try {
            await req.onAck!(evidence)
          } finally {
            acknowledgment = { at, ms: Date.now() - at }
          }
        }),
        onFirst: () => {
          mark()
          req.onFirst?.()
        },
        onText: req.onText && ((delta) => {
          mark()
          last = Date.now()
          if (delta.text.trim()) firstText ??= last
          req.onText?.(delta)
        }),
        onCall: req.onCall && ((call) => {
          calls.push({
            phase: 'tool ready',
            name: call.name,
            at: Date.now(),
            ms: 0,
            key: 'tool ready|' + req.call + '|' + call.id,
          })
          req.onCall?.(call)
        }),
      })
    } finally {
      let at = sent ?? started
      let end = Date.now()
      let key = `${req.call}|${provider}|${req.model}|${started}`
      let preparation = stagedSince(step.at, tally, at)
      let costs = tally
        ? [
          ...prepared(tally, 'count model input', 'counting', 'counted'),
          ...prepared(tally, 'reserve model spend', 'reserving', 'reserved'),
        ]
        : []
      let parts: Part[] = [
        {
          phase: 'provider preparation',
          at: step.at,
          ms: at - step.at,
          ...preparation ? { stages: preparation } : {},
          key: 'prepare|' + key,
        },
        {
          phase: 'model',
          name: provider,
          model: reply?.model || req.model,
          at,
          ms: end - at,
          stages: [reply?.transport, reply?.serviceTier]
            .filter(Boolean).map((stage) => `${stage};dur=0`).join(', ') ||
            undefined,
          ...first == null ? {} : { first: Math.max(0, first - at) },
          ...last == null ? {} : { last: Math.max(0, last - at) },
          ...tokensOf(reply),
          key,
        },
        ...acknowledgment
          ? [{
            phase: 'provider acknowledgment',
            at,
            ms: Math.max(0, acknowledgment.at - at),
            key: 'provider acknowledgment|' + key,
          }, {
            phase: 'record provider acknowledgment',
            ...acknowledgment,
            key: 'record provider acknowledgment|' + key,
          }]
          : [],
        ...firstText == null ? [] : [{
          phase: 'first text',
          at,
          ms: Math.max(0, firstText - at),
          key: 'first text|' + key,
        }],
        ...calls,
        ...costs.map((part) => ({ ...part, key: part.phase + '|' + key })),
      ]
      recordTurns(env, step.turns.map((turn) => [turn, parts]))
    }
  }, base)
