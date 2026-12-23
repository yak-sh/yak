// A call on a binding that never answers, told to the tracker and failed, in a
// Worker's invocation. A Durable Object restarts itself instead, and files its
// stall the same way ({@link stalled}).
import { fencedBindings, type Waits } from '@yaks/durable-object/resets'
import { type Clock, system, within } from '@yaks/fp'
import { deliverDefect, reported } from './defects.ts'

type Tags = Record<string, string | null | undefined>

/** A call that never answered: the fault it is filed under, its name, its
 * first argument and what else its host knows of it. */
export type Stall = { fault: string; call: string; key: unknown; tags?: Tags }

/** How long a stall's report may take to be accepted: the queue can be stuck
 * along with the call that stalled. */
let REPORT_WAIT = 1_000

/** File `error` as the stall it describes, and wait at most a second for the
 * tracker's queue to take it. The console line is what is left when it cannot
 * be sent. */
export let stalled = async (
  error: Error,
  { fault, call, key: asked, tags }: Stall,
  clock: Clock = system,
): Promise<void> => {
  // The rows a queue was sent are no key.
  let key = typeof asked == 'string'
    ? asked
    : Array.isArray(asked)
    ? undefined
    : JSON.stringify(asked)
  let said = { ...tags, call, key }
  console.warn(`yak ${fault}`, JSON.stringify(said))
  await within(
    deliverDefect(error, said, { fault })
      .catch((e) => console.error(`yak ${fault}, not reported`, e)),
    REPORT_WAIT,
    clock,
  )
}

/**
 * `bindings` for one invocation, where each call named in `waits` answers
 * within its wait or fails, saying which call did not answer, so that whoever
 * called the invocation can call again. The stall is filed under `fault`, with
 * `tags` read as it is filed; calls that stall together are filed once.
 *
 * ```ts
 * import { assertRejects } from '@std/assert'
 * import { clock } from '@yaks/testing'
 * let time = clock()
 * let env = answering(
 *   { FILES: { get: (_key: string) => new Promise(() => {}) } },
 *   { FILES: { get: 10_000 } },
 *   { fault: 'reader stalled' },
 *   time,
 * )
 * let asked = assertRejects(() => env.FILES.get('a'), Error, 'FILES.get did not answer')
 * await time.advance(11_000)
 * await asked
 * ```
 */
export let answering = <B extends object>(
  bindings: B,
  waits: Record<string, Waits>,
  { fault, tags }: { fault: string; tags?: () => Tags },
  clock: Clock = system,
): B => {
  let filing: Promise<void> | undefined
  return fencedBindings(
    bindings,
    waits,
    clock,
    (binding) => (called, key, error) => {
      reported(error)
      let call = `${binding}.${called}`
      return filing ??= stalled(
        error,
        { fault, call, key, tags: tags?.() },
        clock,
      )
    },
    (call) => new Error(`${call} did not answer`),
  )
}
