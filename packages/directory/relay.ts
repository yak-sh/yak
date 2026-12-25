// Effects a worker passes to its host. Their code needs what only the host
// holds (keys, the Operators, the bucket), so the worker keeps the claim, the
// waits and the tries, and the host runs the handler over the store's door.
// What the handler writes lands as it is written, not with the run's answer,
// so each handler here is safe to run again.
import {
  type Attempt,
  type Event,
  type Handler,
  type Handlers,
  patient,
  perform,
} from '@yaks/effects'
import { backoff, type Clock, system } from '@yaks/fp'
import type { Bundle, ReadTx } from '@yaks/graph'
import { unheard } from '@yaks/graph/errors'
import { asked, type Ended, ended } from '@yaks/workerd/ended'

/** How a relayed run ended, and what it asked of its attempt. */
export type Answer = Ended & {
  /** it got somewhere: the next failure counts as its first */
  progressed?: boolean
  /** how long it waits to run again */
  defer?: { ms: number; reason?: string }
}

/** The host's half: run `effect` for `event`. `last` says no try follows. */
export type Relay = {
  effect(effect: string, event: Event, last: boolean): Promise<Answer>
}

/** The host's half for many stores: run `effect` for the one `of` tells of. */
export type Relays<Of> = {
  effectFor(
    of: Of,
    effect: string,
    event: Event,
    last: boolean,
  ): Promise<Answer>
}

/** {@link Relays} for the one store. */
export let relayFor = <Of>(at: Relays<Of>, of: Of): Relay => ({
  effect: (effect, event, last) => at.effectFor(of, effect, event, last),
})

let asking = (at: Relay, effect: string): Handler =>
async (
  event,
  _tx,
  _write,
  attempt,
) => {
  let answer: Answer | undefined
  try {
    await asked(async () =>
      answer = await at.effect(effect, event, attempt?.last() ?? true)
    )
  } finally {
    if (answer?.progressed) await attempt?.progressed()
  }
  let defer = answer?.defer
  if (!defer) return
  if (!attempt?.defer) throw new Error(`${effect} waits only pooled`)
  await attempt.defer(defer.ms, defer.reason)
}

/** The worker's half: each of `names` asked of the host. One whose host does
 * not answer waits for it, but for those of `once`, which are never asked
 * twice. */
export let relayed = (
  at: Relay,
  names: readonly string[],
  once: readonly string[] = [],
): Handlers =>
  Object.fromEntries(names.map((name) => [
    name,
    once.includes(name) ? asking(at, name) : patient(asking(at, name), unheard),
  ]))

/** What a host runs relayed effects with. */
export type Host = {
  handlers: Handlers
  tx: ReadTx
  write: (bundles: Bundle[]) => Promise<Bundle[]>
  /** whether a failure is a service not answering for now */
  waits?: (error: unknown) => boolean
  /** hears a failure the handler recorded rather than threw */
  report: (error: unknown, effect: string) => void
  clock?: Clock
}

/** The host's half, over its own handlers. */
export let relaying = (host: Host): Relay => ({
  effect: async (effect, event, last) => {
    let clock = host.clock ?? system
    let answer: Answer = {}
    let attempt: Attempt = {
      last: () => last,
      land: host.write,
      progressed: () => {
        answer.progressed = true
        return Promise.resolve()
      },
      defer: (ms, reason) => {
        answer.defer = { ms, reason }
        return Promise.resolve()
      },
      perform: perform({
        clock,
        wait: backoff,
        tries: 3,
        report: (error) => host.report(error, effect),
        defer: (until) =>
          answer.defer = { ms: Math.max(1, until - clock.now()) },
        save: async (patch) => {
          await host.write([{ ...patch, entity: event.entity }])
        },
      }),
    }
    let how = await ended(async () => {
      let run = host.handlers[effect]
      if (!run) throw new Error(`this host has no code for ${effect}`)
      await run(event, host.tx, (rows) => host.write(rows), attempt)
    }, host.waits)
    return { ...how, ...answer }
  },
})
