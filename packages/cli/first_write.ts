// A process serves nothing anyone can see until the row naming its roles is
// committed, and that row's stamps are of when its write began. One that is
// slow to commit says here where the time went: queued behind another writer,
// spent by this thread, or, where neither, waiting on something else such as a
// read on another thread.
import { asking } from '@yaks/graph/asker'
import { how, since, type Spent, spent } from './stall.ts'

let secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** Runs `write`, a process's first, and tells `report` of one that took
 * `after` ms or more: how long it waited for the write lock, how its thread
 * spent the time, and how long the process had been up when it began. `begun`
 * is called once its transaction has begun. */
export let timedFirst = async <T>(
  write: () => T | Promise<T>,
  report: (error: Error) => void,
  {
    after = 5000,
    begun = () => {},
    now = () => performance.now(),
    read = () => spent('thread-self'),
  }: {
    after?: number
    begun?: () => void
    now?: () => number
    read?: () => Spent | undefined
  } = {},
): Promise<T> => {
  let locked: number | undefined
  let start = now(), was = read()
  try {
    return await asking({
      door: 'process write',
      locked: (ms) => {
        locked = (locked ?? 0) + ms
        begun()
      },
    }, write)
  } finally {
    let ms = now() - start
    if (ms >= after) {
      let waited = locked == undefined
        ? 'it never got the write lock'
        : `it waited ${secs(locked)} for the write lock`
      report(Object.assign(
        new Error(`the process's first write took ${secs(ms)}`, {
          cause: new Error(
            `${waited}; ${how('its thread', ms, since(was, read()))}; ` +
              `the process had been up ${secs(start)} when it began`,
          ),
        }),
        { name: 'SlowFirstWrite' },
      ))
    }
  }
}
