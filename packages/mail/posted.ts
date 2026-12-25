// One letter handed to a provider, over @yaks/outside: it goes once, the
// host's observer hears how the provider fared, and a handover that ended
// without an answer says whether the letter may have left. Whether it goes
// again is the delivery's to decide (./send.ts).
import { Undeliverable, Unsent, Unsure } from '@yaks/host/senders'
import { call, CallFailed, type Operation, type Options } from '@yaks/outside'
import { unconnected } from '@yaks/outside/http'

/** What names a provider's send, and how long it may take. */
export type Posting = Pick<
  Operation,
  'service' | 'name' | 'attemptTimeout' | 'reportAfter' | 'scope'
>

let words = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

// What the last raw failure means for the letter, the counted call its cause.
let outcome = (cause: CallFailed): Error => {
  let { raw } = cause
  if (raw instanceof Undeliverable) return raw
  if (raw instanceof Unsent) {
    return new Unsent(raw.message, raw.retry.after, raw.detail, { cause })
  }
  if (raw instanceof Unsure) {
    return new Unsure(raw.message, raw.retry.after, { cause })
  }
  return unconnected(raw)
    ? new Unsent(`not sent: ${words(raw)}`, undefined, undefined, { cause })
    : new Unsure(`the letter may have left: ${words(raw)}`, 1000, { cause })
}

/**
 * Hand a letter over once. `send` returns whatever the provider answered, a
 * refusal of the letter too, and throws only where it did not answer:
 * `Unsent` where the provider said it took nothing, `Unsure` where it may
 * have. A connection that was never made is `Unsent`; any other failure, such
 * as one that dropped or timed out, is `Unsure`.
 *
 * ```ts
 * import { posted } from '@yaks/mail/posted'
 * import { equal } from '@yaks/testing'
 *
 * let failing = (said: string) =>
 *   posted({ service: 'post', name: 'send' }, () =>
 *     Promise.reject(new TypeError(said))).catch((e) => e.name)
 * equal(await failing('client error (Connect): refused'), 'Unsent')
 * equal(await failing('connection closed'), 'Unsure')
 * ```
 */
export let posted = async <T>(
  operation: Posting,
  send: (signal: AbortSignal) => Promise<T>,
  options: Pick<Options, 'observe' | 'clock'> = {},
): Promise<T> => {
  try {
    return await call(
      {
        ...operation,
        replay: { kind: 'never' },
        transient: ({ error }) => !(error instanceof Undeliverable),
      },
      send,
      options,
    )
  } catch (error) {
    throw error instanceof CallFailed ? outcome(error) : error
  }
}
