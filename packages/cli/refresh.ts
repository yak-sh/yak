// What a read worker holds in memory, brought current again and again while it
// lives. The ids a screen admits and the vectors follow logs that keep only
// their newest rows, about a quarter of an hour of the box's writes, and a
// copy further behind is read whole by the search that next asks for it: the
// person's screen in 220-340 ms and the vectors in 5-6 s, of the 700 ms a
// prompt's recall has (T-7859). Following a minute's writes took about 40 ms.
import { type Clock, system } from '@yaks/fp'

/** How long after one refresh ends the next begins. */
export let EVERY = 60_000

/** Run `load` every `every` ms, each once the one before has ended, until the
 * returned function is called. One that fails is told to `failed`, and the
 * next still runs. */
export let refreshing = (
  load: () => Promise<void>,
  { every = EVERY, clock = system, failed }: {
    every?: number
    clock?: Clock
    failed?: (error: unknown) => unknown
  } = {},
): () => void => {
  let stopped = false, cancel = () => {}
  let arm = () => {
    if (!stopped) cancel = clock.after(every, () => void run())
  }
  let run = async () => {
    try {
      await load()
    } catch (error) {
      failed?.(error)
    }
    arm()
  }
  arm()
  return () => {
    stopped = true
    cancel()
  }
}
