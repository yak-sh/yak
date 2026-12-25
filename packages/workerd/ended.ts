// Work one Worker does for another over an RPC, such as what needs a key only
// the kernel holds. An error crossing an RPC loses its name, which says whether
// the work is asked for again, so how the work ended is answered as data.
import { evicted } from '@yaks/durable-object/resets'
import { Unsent } from '@yaks/host/senders'

/** How the work ended: with nothing, or with the failure that ended it. */
export type Ended = {
  error?: { name: string; message: string; stack?: string }
}

/** Do the work for a caller in another Worker, its failure answered. One that
 * `waits` says is a service not answering for now is `Unsent`. */
export let ended = async (
  work: () => Promise<unknown>,
  waits: (error: unknown) => boolean = () => false,
): Promise<Ended> => {
  try {
    await work()
    return {}
  } catch (e) {
    let { name, message, stack } = e instanceof Error ? e : Error(String(e))
    return { error: { name: waits(e) ? 'Unsent' : name, message, stack } }
  }
}

/** Ask for work {@link ended} answers, and throw the failure it ended with. A
 * deploy that replaces the Worker doing it cuts the call off: `Unsent`, so it
 * is asked for again and not reported. */
export let asked = async (call: () => Promise<Ended>): Promise<void> => {
  let answer: Ended
  try {
    answer = await call()
  } catch (e) {
    if (evicted(e)) throw new Unsent(`the work was cut off: ${e}`)
    throw e
  }
  let { error } = answer
  if (error) throw Object.assign(new Error(error.message), error)
}
