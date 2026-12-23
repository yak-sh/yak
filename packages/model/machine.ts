// A hosted conversation's model steps on its person's own machine, exported as
// `@yaks/model/machine`: the provider `machine`, which forwards each step to
// the providers that machine serves (./step.ts) over whatever `fetch` the host
// reaches it by, and what a step does when the machine can't answer it.
//
// The machine is asked for a model by the model's own name, and which of its
// providers answers is the machine's to say (@yaks/model `serving`). So the
// host names no provider there: it lists one model for each provider a machine
// lends ({@link Lends}), in the order asked. A step whose model
// the machine can't answer (the tunnel is down, the provider's allowance is
// spent, the provider takes no such input) is asked of the next provider's
// model, and then of the hosted model, which the host charges as it charges
// every hosted step. A step nobody asked for at that moment (a knock, a
// wake-up) has no hosted model to fall to: it waits for the machine.
//
// Before any step, a machine that carries on its person's conversation itself
// is asked for the whole turn (@yaks/model/step `TURN`, @yaks/harness/turns):
// it is sent the newest words after what was said before them, and its own
// agent's reply is the step's, so the conversation keeps it as its message and
// the turn ends there. A machine
// that can't answer the turn passes it to the legs above, as any leg does, and
// each such failure is reported. A machine that restarts cuts the turn's answer
// but not the turn, which its agent carries on, so the turn is asked for again
// and answered with the same reply.
import {
  type Item,
  message,
  type Model,
  ModelError,
  type Request,
  spent,
} from './mod.ts'
import { forwarding, TURN, turnWords } from './step.ts'

/** The provider a conversation's machine-served steps are asked of
 * (`provider{name, transport: 'machine'}`). */
export const MACHINE = 'machine'

// How many times a turn whose answer was cut is asked for again.
const AGAIN = 5

/** Explicitly use the caller's machine for every model step. */
export const MACHINE_ONLY = 'machine-only'

/** Whether this provider forwards model steps to the person's machine. */
export let onMachine = (provider: unknown): boolean =>
  provider == MACHINE || provider == MACHINE_ONLY

/** What a machine is asked for: a model for each provider it lends, and the
 * window, in tokens, the machine serves it with (`model.context`), which
 * nothing on this side can list, since the machine answers only steps. */
export type Lends = { model: string; context?: number }[]

/** One way to answer a step: a model, the name it is asked under, and whether
 * the host charges for it (a hosted model) rather than the machine's owner. */
export type Leg = { model: Model; name: string; hosted?: boolean }

/**
 * What a machine is sent for the turn a step begins (@yaks/model/step
 * `TURN`, `turnWords`): the step's newest words, the user items after the
 * conversation's last reply, call or result with the pictures and documents
 * sent with them, after what was said before them,
 * each saying who it is from. What was said is the step's words and replies;
 * a call stands where it was made, without its arguments or what it answered.
 * Nothing else of the asking agent's own goes, since the machine's agent answers
 * with its own instructions and tools; it reads what was said before only to
 * begin the conversation there. None where the step begins no turn: it
 * follows the turn's own calls, asks typed questions, or wants media.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { turnOf } from '@yaks/model/machine'
 * let ask = (items: object[]) =>
 *   turnOf({ model: 'm', items, tools: [{ name: 't', description: '', parameters: {} }], instructions: 'Be the Operator.' } as never)
 * equal(ask([
 *   { kind: 'user', text: 'Hi' },
 *   { kind: 'call', id: 'c', name: 't', args: '{"a":1}' },
 *   { kind: 'result', id: 'c', output: 'ok' },
 *   { kind: 'assistant', text: 'Hello', id: 'r' },
 *   { kind: 'instruction', text: 'Skills: …' },
 *   { kind: 'user', text: 'What is open?', from: 'Ada' },
 * ]), {
 *   model: 'm',
 *   items: [
 *     { kind: 'user', text: 'Hi' },
 *     { kind: 'call', id: 'c', name: 't', args: '{}' },
 *     { kind: 'result', id: 'c', output: '' },
 *     { kind: 'assistant', text: 'Hello' },
 *     { kind: 'user', text: 'From Ada:\nWhat is open?' },
 *   ],
 *   tools: [],
 * })
 * equal(ask([{ kind: 'user', text: 'Go' }, { kind: 'call', id: 'c', name: 't', args: '{}' }, { kind: 'result', id: 'c', output: 'ok' }]), undefined)
 * ```
 */
export let turnOf = (req: Request): Request | undefined => {
  if (req.questions || req.modalities?.some((m) => m != 'text')) return
  let { earlier, words } = turnWords(req.items)
  if (!words.length) return
  let {
    instructions: _instructions,
    turnContext: _context,
    cachePrefix: _prefix,
    anchor: _anchor,
    held: _held,
    history: _history,
    ...rest
  } = req
  return {
    ...rest,
    items: [...earlier.flatMap(said), ...words.map((i) => message(i))],
    tools: [],
  }
}

// An earlier item as the machine is sent it ({@link turnOf}).
let said = (i: Item): Item[] =>
  i.kind == 'user'
    ? [message(i)]
    : i.kind == 'assistant'
    ? [message({ kind: 'assistant', text: i.text, from: i.from })]
    : i.kind == 'call'
    ? [{ kind: 'call', id: i.id, name: i.name, args: '{}' }]
    : i.kind == 'result'
    ? [{ kind: 'result', id: i.id, output: '' }]
    : []

/**
 * A model whose one step is a whole turn ({@link turnOf}) on the machine
 * `reach` finds for it, through its tunnel; each failure of the relay is told
 * to `report`, but a stop its caller asked for, a plan the machine's own
 * account has used up (@yaks/model `spent`), and a sign-in the machine's
 * provider no longer holds (`no_credential`): those are the person's
 * allowance met or their own login to renew, nothing for this side to fix,
 * and the step falls to the next leg.
 *
 * ```ts
 * import { ModelError } from '@yaks/model'
 * import { equal } from '@yaks/testing'
 * import { machineTurns } from '@yaks/model/machine'
 * let told: string[] = []
 * let failing = (code: string) =>
 *   machineTurns(() => Promise.reject(new ModelError(code)), (e) => told.push(e.code))
 * let ask = { model: 'm', items: [{ kind: 'user', text: 'Hi' }], tools: [] } as never
 * for (let code of ['limit', 'usage_limit_reached', 'no_credential', 'unreachable']) {
 *   await failing(code)(ask).catch(() => {})
 * }
 * equal(told, ['unreachable'])
 * ```
 */
export let machineTurns = (
  reach: (req: Request) => Promise<typeof fetch | null>,
  report: (error: ModelError) => void,
): Model =>
async (req) => {
  try {
    let sent = turnOf(req)
    if (!sent) throw new ModelError('arguments', 'This step begins no turn')
    let fetch = await reach(req)
    if (!fetch) {
      throw new ModelError(
        'unreachable',
        'No machine serves the person this conversation is with',
      )
    }
    return await forwarding({ fetch }, { path: TURN, again: AGAIN })(sent)
  } catch (error) {
    if (
      error instanceof ModelError && !req.signal?.aborted && !spent(error) &&
      error.code != 'no_credential'
    ) {
      report(error)
    }
    throw error
  }
}

/**
 * The models a step asking the machine for `asked` goes to, in order: `asked`
 * itself, then the model of each other provider the machine lends.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { namesFor } from '@yaks/model/machine'
 * let lends = [{ model: 'a' }, { model: 'b' }]
 * equal(namesFor('a', lends), ['a', 'b'])
 * equal(namesFor('other', lends), ['other', 'a', 'b'])
 * ```
 */
export let namesFor = (asked: string, lends: Lends): string[] => [
  asked,
  ...lends.map((l) => l.model).filter((m) => m != asked),
]

/**
 * One model out of several ways to answer: each step asks `legs(req)` in
 * order and is answered by the first that answers. A leg that fails before
 * its first output with a `ModelError` passes the step to the next; one that
 * had begun to answer, a stop the caller asked for, and the last leg's failure
 * are thrown as they came. `fell` is told before a hosted leg is asked after
 * another failed, with the request it will be sent and the failure, and
 * answers the request to send. A step with no hosted leg waits for the
 * machine: its last failure before any output is thrown as a wait
 * until readiness or the provider's own retry time, and counts no failure.
 * Explicit work with no readiness signal can pass `wait: false`.
 *
 * ```ts
 * import { type Model, ModelError } from '@yaks/model'
 * import { equal } from '@yaks/testing'
 * import { falling } from '@yaks/model/machine'
 * let off: Model = () => Promise.reject(new ModelError('unreachable'))
 * let on: Model = (req) =>
 *   Promise.resolve({ id: 'r', model: req.model, items: [] })
 * let model = falling(() => [
 *   { model: off, name: 'mine' },
 *   { model: on, name: 'hosted', hosted: true },
 * ])
 * equal((await model({ model: 'mine', items: [], tools: [] })).model, 'hosted')
 * let waits = falling(() => [{ model: off, name: 'mine' }])
 * let error = await waits({ model: 'mine', items: [], tools: [] })
 *   .catch((e) => e)
 * equal([error.code, error.retry], ['unreachable', {
 *   defer: true,
 *   resume_on: 'machine',
 * }])
 * ```
 */
export let falling = (
  legs: (req: Request) => Leg[] | Promise<Leg[]>,
  fell?: (req: Request, error: ModelError) => Request | Promise<Request>,
  { wait = true } = {},
): Model =>
async (req) => {
  let all = await legs(req)
  let failed: ModelError | undefined
  let after: number | undefined
  for (let [i, leg] of all.entries()) {
    let begun = false
    let sent: Request = { ...req, model: leg.name }
    if (failed && leg.hosted && fell) sent = await fell(sent, failed)
    try {
      return await leg.model({
        ...sent,
        onFirst: () => {
          begun = true
          sent.onFirst?.()
        },
        onText: sent.onText && ((text) => {
          begun = true
          sent.onText!(text)
        }),
      })
    } catch (error) {
      req.signal?.throwIfAborted()
      if (!(error instanceof ModelError) || begun) throw error
      let retry = error.retry?.after
      if (retry && retry > 0) after = Math.min(after ?? retry, retry)
      if (i == all.length - 1) {
        throw !wait || all.some((l) => l.hosted) ? error : away(error, after)
      }
      failed = error
    }
  }
  throw failed ?? new ModelError('provider', 'No model answers this step')
}

// A machine's failure waits for readiness, with an alarm where its provider
// named a retry time.
let away = (error: ModelError, after?: number) =>
  new ModelError(
    error.code,
    error.message,
    {
      defer: true,
      resume_on: 'machine',
      ...after ? { after } : {},
    },
    error.response,
  )
