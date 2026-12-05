// What the store mover answers about a store (workers/yak mover.ts, D-45640):
// the stores a sweep asks, where each rule stands in one, and what a
// rehearsal of it found.

/** A rule's name: where its stamp is kept in a store's memory, and the
 * `BOUNDARIES` entry its live release adds. */
export type Mark = `yak/store/${string}`

/** How far one rule got in one store. `past` is the last row it moved past,
 * in the order the store holds its rows, and `passed` the rows before it on
 * its page, which the walk resumes past should `past` be erased; `after` was
 * that row newest first,
 * as releases before stored order walked, and a walk it alone stands for
 * starts over. `unspoken` is a word the rule reads that this store does not
 * declare, so it held nothing to move. */
export type Stamp = {
  moved: number
  /** Durable destination records; present only for forwarding rules. */
  forwarded?: number
  at: string
  past?: string
  passed?: string[]
  after?: string
  done?: string
  unspoken?: string
  failed?: string
}

/** Where one rule stands in one store, as a wake answers it. */
export type Standing = Partial<Stamp> & { mark: Mark; live: boolean }

/** What one rule's rehearsal found in one store: the rows it would move, and
 * how many it moved, in how many batches, before its bound. */
export type Rehearsal = {
  mark: Mark
  rows: number
  moved: number
  forwarded?: number
  batches: number
  unspoken?: string
  failed?: string
}

/** One store a sweep asks: its name, and what a person calls it. */
export type Swept = { store: string; at: string }
