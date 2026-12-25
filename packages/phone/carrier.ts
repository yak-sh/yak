// One request to a carrier, over @yaks/outside: how often it may go is its
// operation's to say, each failure is told to the host's observer, and one
// that ends without an answer rejects as the senders' outcomes say it.
import { Unsent, Unsure } from '@yaks/host/senders'
import { call, CallFailed, type Operation, type Options } from '@yaks/outside'

/** A carrier gave no answer to what it was asked, so it may have done it: a
 * lost connection, a 5xx, or time running out. A caller that can ask again
 * reads it as any `Unsent`; a text ends {@link texted}. */
export class Unanswered extends Unsent {}

/** What an attempt throws for an answer that says nothing of what was asked;
 * `refused` where it says the carrier did not take it (a 429). */
export class Quiet extends Error {
  readonly refused: boolean
  constructor(message: string, refused = false) {
    super(message)
    this.name = 'Quiet'
    this.refused = refused
  }
}

/// quiet(429) -> true
/// quiet(503) -> true
/// quiet(400) -> false
/** Whether an HTTP status is a carrier not answering for now. */
export let quiet = (status: number): boolean => status == 429 || status >= 500

let AGAIN = 30_000

/** Ask a carrier. An attempt returns whatever the carrier answered, a refusal
 * too, and throws only where it did not answer. What ends unanswered rejects
 * {@link Unanswered}, or `Unsent` where the carrier turned it away. */
export let exchange = async <T>(
  operation: Omit<Operation, 'transient'>,
  ask: (signal: AbortSignal) => Promise<T>,
  options: Options = {},
): Promise<T> => {
  try {
    return await call({ ...operation, transient: () => true }, ask, options)
  } catch (cause) {
    if (!(cause instanceof CallFailed)) throw cause
    let { raw } = cause
    let { service, name } = operation
    let why = raw instanceof Quiet
      ? raw.message
      : raw instanceof Error && raw.name == 'TimeoutError'
      ? `${service} did not answer ${name} in time`
      : `${service} could not be reached for ${name}`
    let Kind = raw instanceof Quiet && raw.refused ? Unsent : Unanswered
    throw new Kind(why, AGAIN, undefined, { cause })
  }
}

/** A text handed over at most once: one the carrier did not answer may have
 * gone, so it is `Unsure`, never `Unsent`. */
export let texted = async <T>(send: () => Promise<T>): Promise<T> => {
  try {
    return await send()
  } catch (cause) {
    if (!(cause instanceof Unanswered)) throw cause
    throw new Unsure(cause.message, undefined, { cause })
  }
}
