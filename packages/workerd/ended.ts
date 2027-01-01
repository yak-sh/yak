// Work one Worker does for another over an RPC, such as what needs a key only
// the kernel holds. An error crossing an RPC loses its name, which says whether
// the work is asked for again, so how the work ended is answered as data.
import { evicted } from '@yaks/durable-object/resets'
import { Unsent } from '@yaks/host/senders'
import { counted } from '@yaks/tracker/report'
import { onFile } from './defects.ts'
import { HELD, heldError } from './held.ts'

/** How the work ended: with what it came to, or with the failure that ended
 * it and when it asks to be tried again. */
export type Ended<T = unknown> = {
  value?: T
  error?: {
    name: string
    message: string
    stack?: string
    /** when it asks to be tried again (@yaks/effects `Failure`) */
    retry?: { after?: number; defer?: boolean }
    /** an observer was told of it already (@yaks/outside `CallFailed`), or it
     * is on file (./defects.ts `onFile`), so a reporter on the other side adds
     * nothing */
    counted?: true
  }
}

/** Do the work for a caller in another Worker, its failure answered. One that
 * `waits` says is a service not answering for now is `Unsent`. */
export let ended = async <T>(
  work: () => Promise<T>,
  waits: (error: unknown) => boolean = () => false,
): Promise<Ended<T>> => {
  try {
    return { value: await work() }
  } catch (e) {
    let { name, message, stack } = e instanceof Error ? e : Error(String(e))
    let { retry } = Object(e) as NonNullable<Ended['error']>
    return {
      error: {
        name: waits(e) ? 'Unsent' : name,
        message,
        stack,
        ...retry ? { retry } : {},
        ...counted(e) || onFile(e) ? { counted: true } : {},
      },
    }
  }
}

/** Ask for work {@link ended} answers: what it came to, or the failure it
 * ended with, thrown. A
 * deploy that replaces the Worker doing it cuts the call off: `Unsent`, so it
 * is asked for again and not reported. A recovery hold refuses before
 * the handler runs: `Busy`, so callers can defer as for a 503. */
export let asked = async <T>(call: () => Promise<Ended<T>>): Promise<T> => {
  let answer: Ended<T>
  try {
    answer = await call()
  } catch (e) {
    if (e instanceof Error && e.message == HELD) throw heldError(e)
    if (evicted(e)) throw new Unsent(`the work was cut off: ${e}`)
    throw e
  }
  let { error } = answer
  if (error) throw Object.assign(new Error(error.message), error)
  return answer.value as T
}
