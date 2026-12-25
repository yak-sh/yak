// A platform operation has one address and one answer, wherever it runs.
import {
  type Actor,
  type Bundle,
  type Comp,
  type Eid,
  type Graph,
  mint,
  signed,
  Stale,
  status,
  who,
} from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { sleep } from '@yaks/fp'
import { Busy, CallError } from '@yaks/tools/errors'
import { labelled } from '@yaks/vocab'
import type { Handler } from './registry.ts'

/** A callable effect's vocabulary entity. */
export let effectEid: (name: string) => Eid = labelled(derivedEid).effect

/** The effect run owned by this call. */
export let callRun = (call: Eid): Eid => derivedEid('effect call|' + call)

/** The lasting entity a store's `onceOwed` runs of `handler` stand on
 * (./enqueue.ts). */
export let standing = (handler: string): Eid =>
  derivedEid('effect standing|' + handler)

/** The answer kept for this invocation. */
export let effectResult = (id: Eid): Eid => derivedEid('effect result|' + id)

/** What a declared match committed for an invocation, before platform I/O. */
export type Invocation = {
  args: Record<string, unknown>
  call?: Eid
  /** A recurring firing's new call, prepared from the schedule. */
  each?: Bundle
  actor?: Actor
  match?: string
  id?: string
}

/** Who asked, and where a streaming operation may publish partial results. */
export type OperationContext = {
  id: Eid
  source: Eid
  actor?: Actor
  progress: (answer: EffectAnswer) => Promise<void>
  /** Aborts when the worker running it leaves the pool. An operation that
   * only waits on work that goes on without it answers where that stands. */
  signal?: AbortSignal
}

/** The words and data one operation answers together. */
export type EffectAnswer = { body?: string; value?: Comp }

/** One operation over a capability lent by a host. */
export type Operation = (
  args: Record<string, unknown>,
  context: OperationContext,
) => EffectAnswer | Promise<EffectAnswer>

/** Interpret literals and the values captured by a declared match. */
export let boundArgs = (
  args: Record<string, unknown>,
  vars: Record<string, unknown>,
): Record<string, unknown> => {
  let value = (v: unknown): unknown => {
    if (typeof v == 'string' && /^\$\w+$/.test(v)) return vars[v.slice(1)]
    if (Array.isArray(v)) return v.map(value)
    if (v && typeof v == 'object') return boundArgs(v as Comp, vars)
    return v
  }
  return Object.fromEntries(
    Object.entries(args).map(([k, v]) => [k, value(v)])
      .filter(([, v]) => v !== undefined),
  )
}

/** Capture a call as it stood when it became due. */
export let invocationOf = (row: Bundle): Invocation => {
  let call = row.call as Comp
  let wake = row.wake as Comp | undefined
  let fired = (row.fired as Comp | undefined)?.at
  let source = row.entity.eid
  let actor = who(row) ?? undefined
  let each =
    fired && (wake?.every || Array.isArray(wake?.while) && wake.while.length)
      ? {
        entity: { eid: derivedEid(`call ${source} ${fired}`) },
        call: { to: call.to, args: call.args, source },
        execution: {},
      }
      : undefined
  return {
    args: (call.args ?? {}) as Comp,
    call: each?.entity.eid ?? source,
    ...each ? { each } : {},
    ...actor ? { actor } : {},
    ...typeof call.id == 'string' ? { id: call.id } : {},
  }
}

/** Record an operation's result against its call, or its matched subject. */
export let answering =
  (name: string, run: Operation): Handler => async (e, tx, write, attempt) => {
    let invocation = e.invocation!
    let key = invocation.call ?? e.run ?? mint()
    let eid = effectResult(key)
    let source = invocation.call ?? e.entity.eid
    let [prior] = await tx.get([eid], ['result'])
    if (prior?.result) return

    if (invocation.each && !(await tx.get([source], ['call']))[0]?.call) {
      await write(signed([invocation.each], invocation.actor ?? null))
    }
    let began = performance.now()
    let output = (answer: EffectAnswer): Bundle => ({
      entity: { eid },
      output: {
        source,
        id: invocation.id ?? key,
        value: {
          ...answer.value,
          ...invocation.match ? { match: invocation.match } : {},
        },
      },
      content: { body: answer.body ?? '' },
    })
    let finish = async (answer: EffectAnswer, error?: Bundle) => {
      try {
        await write([{
          ...output(answer),
          ...error,
          result: {
            ...invocation.call ? { call: invocation.call } : {},
            ms: Math.round(performance.now() - began),
          },
          $was: { result: { ms: null } },
        }])
      } catch (err) {
        if (
          !(err instanceof Stale) ||
          !(await tx.get([eid], ['result']))[0]?.result
        ) {
          throw err
        }
      }
    }
    let answer: EffectAnswer
    try {
      answer = await run(invocation.args, {
        id: key,
        source,
        actor: invocation.call ? invocation.actor : e.actor,
        signal: attempt?.leaving,
        progress: async (partial) => {
          try {
            await write([{
              ...output(partial),
              $was: { result: { ms: null } },
            }])
          } catch (error) {
            if (!(error instanceof Stale)) throw error
          }
        },
      })
    } catch (error) {
      let body = error instanceof Error ? error.message : String(error)
      if (
        error instanceof CallError ||
        status(error) < 500 && !(error instanceof Stale) && status(error) != 429
      ) {
        if (attempt?.retry) {
          await attempt.retry(() =>
            finish({ body }, {
              entity: { eid },
              refusal: {
                code: error instanceof CallError ? error.code : 'refused',
              },
            })
          )
        } else {
          await finish({ body }, {
            entity: { eid },
            refusal: {
              code: error instanceof CallError ? error.code : 'refused',
            },
          })
        }
        return
      }
      if (!attempt || attempt.last()) {
        let failed = () =>
          finish({ body }, {
            entity: { eid },
            exception: {
              type: error instanceof Error ? error.name : name,
              value: body,
            },
          })
        if (attempt?.retry) await attempt.retry(failed)
        else await failed()
      }
      throw error
    }
    if (attempt?.retry) await attempt.retry(() => finish(answer))
    else await finish(answer)
  }

/** Ask a callable effect and await its recorded answer. Cancelling the wait
 * leaves the durable invocation to finish. */
export let requestEffect = async (
  g: Graph,
  name: string,
  args: Comp | (() => Promise<Comp>),
  options: {
    id: Eid
    source?: Eid
    actor?: Actor | null
    signal?: AbortSignal
    defer?: boolean
  },
): Promise<Bundle> => {
  let eid = options.id
  let [prior] = await g.get([eid], ['call'])
  if (!prior?.call) {
    try {
      await g.apply(signed([{
        entity: { eid },
        call: {
          to: effectEid(name),
          args: typeof args == 'function' ? await args() : args,
          source: options.source,
        },
        $was: { call: { to: token(null) } },
      }], options.actor ?? null))
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
  }
  let result = effectResult(eid)
  let wait = 5
  for (;;) {
    let [answer] = await g.get([result])
    if (answer?.result) return answer
    let [run] = await g.get([callRun(eid)], ['effect'])
    if ((run?.effect as Comp | undefined)?.state == 'failed') {
      throw new Error(String((run.effect as Comp).error))
    }
    if (options.signal?.aborted) throw options.signal.reason
    if (options.defer) throw new Busy('Waiting for ' + name, 250)
    await sleep(wait, options.signal)
    wait = Math.min(250, wait * 2)
  }
}
