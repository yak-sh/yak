/**
 * What an object's written rows were spent on. A row written costs what a
 * thousand rows read do, and Cloudflare's analytics say how many an object
 * wrote, never which statements wrote them. So the object adds up each
 * statement that wrote, under the innermost work that ran it, and says the
 * lot once they pass `EVERY` rows: a thousand one-row requests are named as
 * surely as one heavy one. What an object wrote short of that when its
 * instance ends goes unsaid.
 *
 * @module
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Entry, type Group, group, tally } from './profile.ts'
import type { Sample } from './sql.ts'

/** How many written rows an object says at once. */
export let EVERY = 1000
// How many kinds of work a bill keeps, how many statements of each, how many
// of either it names, and how much of a statement's shape.
let KINDS = 32, SHAPES = 24, NAMED = 6, SHOWN = 200

/** One statement's part of a bill, by its value-free shape. */
export type Line = Pick<Entry, 'shape' | 'calls' | 'rowsWritten'>

/** The rows written since the last bill, heaviest work first. */
export type Bill = {
  rowsWritten: number
  work: { name: string; rowsWritten: number; statements: Line[] }[]
}

export type Billing = {
  /** Count one statement under the work running it. */
  count: (sample: Sample) => void
  /** Run `work` as `name`, across its awaits and what it leaves running. */
  run: <T>(name: string, work: () => T | Promise<T>) => Promise<T>
}

/**
 * Bill written rows to the work that wrote them.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let said: Bill[] = []
 * let { count, run } = billing((bill) => said.push(bill), 10)
 * let wrote = (rowsWritten: number) =>
 *   count({ shape: 'insert "note"', rowsRead: 0, rowsWritten })
 * await run('POST /apply', () => wrote(4))
 * await run('alarm', () => run('effect weigh', () => wrote(7)))
 * equal(said, [{
 *   rowsWritten: 11,
 *   work: [
 *     { name: 'effect weigh', rowsWritten: 7, statements: [{ shape: 'insert "note"', calls: 1, rowsWritten: 7 }] },
 *     { name: 'POST /apply', rowsWritten: 4, statements: [{ shape: 'insert "note"', calls: 1, rowsWritten: 4 }] },
 *   ],
 * }])
 * ```
 */
export let billing = (say: (bill: Bill) => void, every = EVERY): Billing => {
  let here = new AsyncLocalStorage<string>()
  let kinds = new Map<string, Group>()
  let written = 0
  let flush = () => {
    if (written < every) return
    let bill = {
      rowsWritten: written,
      work: heaviest(
        [...kinds].map(([name, { total, shapes }]) => ({
          name,
          rowsWritten: total.rowsWritten,
          statements: heaviest(
            [...shapes.values()].map(({ shape, calls, rowsWritten }) => ({
              shape,
              calls,
              rowsWritten,
            })),
          ),
        })),
      ),
    }
    kinds = new Map()
    written = 0
    say(bill)
  }
  return {
    count: (sample) => {
      let name = here.getStore() ?? 'unnamed'
      if (!kinds.has(name) && kinds.size >= KINDS) name = 'other'
      let kind = kinds.get(name)
      if (!kind) kinds.set(name, kind = group(SHOWN))
      tally(kind, sample, SHAPES)
      written += sample.rowsWritten
    },
    run: async (name, work) => {
      try {
        return await here.run(name, work)
      } finally {
        flush()
      }
    },
  }
}

let heaviest = <T extends { rowsWritten: number }>(list: T[]) =>
  list.sort((a, b) => b.rowsWritten - a.rowsWritten).slice(0, NAMED)
