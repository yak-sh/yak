// The write log as a storage keeps it: the rows @yaks/api's log (`./log` there)
// reads and writes beside a graph. It needs a connection and no vocabulary, and
// it runs on the graph's connection, so a row written inside a graph's
// transaction commits with it. @yaks/sqlite `writes` is the one over SQLite.

/** A key with this prefix keeps its receipt for good. */
export let DURABLE = 'outbox:'

/** A key a writer named starts with this, after {@link DURABLE} or without it:
 * what tells a key kept as its sender said it from a named one. */
export let RECEIPT = 'receipt:'

/** One kept write. `search` is its address's query, the options it was sent
 * with (`?stamp=0`), where it had any. */
export type Kept = {
  seq: number
  headers: string
  body: string
  search?: string
}

/** A kept write as a list shows it: its body, key and answer only when one is
 * asked for by its place. */
export type Listed = {
  seq: number
  at: string
  state: string
  tries: number
  why: string | null
  status: number | null
  audit: number
  headers: string
  body?: string
  idempotency_key?: string | null
  answer?: string | null
}

/** A write the log holds under a key. */
export type KeyedWrite = {
  seq: number
  state: string
  why: string | null
  /** null where the answer is kept in parts ({@link WriteLog.outcome}) */
  answer: string | null
  audit: boolean
  headers?: string
}

/** A write's stored input and answer. */
export type Stored = {
  seq: number
  state: string
  headers: string
  body: string
  answer: string | null
}

/** A row to add: waiting, unless it says it is applied already. */
export type Added = {
  at: string
  headers: string
  body: string
  key: string | null
  /** its address's query ({@link Kept}) */
  search?: string
  applied?: { answer: string | null }
}

export type WriteLog = {
  /** What the log's rows belong to, for what a caller remembers of it. */
  connection: object
  /** Its tables and indexes, made or brought up to date. */
  raise: () => void
  /** Add a row. Its place is read back only when `placed` asks, since a
   * returned row is a row read. */
  add: (row: Added, placed?: boolean) => number
  /** Delete a bounded batch of applied receipts older than `window` ms, never a
   * durable or audited one; an empty tail is looked at once a tenth of it. */
  expire: (now: number, window: number) => void
  /** A waiting write is running, its try counted. */
  started: (seq: number) => void
  /** A running write waits again, its try not counted; without `seq`, all. */
  unstarted: (seq?: number) => void
  /** Settle what a reset left: running writes are `interrupted`, and writes
   * kept before tries were tracked are `unreviewed`. */
  interrupted: () => { running: number; unreviewed: number }
  /** Kept writes: one by its place, the last hundred, or the unapplied ones. */
  list: (seq?: number, recent?: boolean) => Listed[]
  /** Retry an interrupted, unreviewed or failed audited write. */
  retry: (seq: number) => boolean
  /** A write held for review. */
  kept: (seq: number) => Kept | undefined
  /** The write a key was sent with, its headers when asked. */
  found: (key: string, headers?: boolean) => KeyedWrite | undefined
  /** The rows whose key no writer named ({@link RECEIPT}). */
  unnamed: () => { seq: number; key: string; headers: string }[]
  rename: (seq: number, key: string, headers: string) => void
  /** Keep an answer in parts, each within a row's limit. */
  part: (seq: number, answer: string) => void
  /** The answer kept in parts. Throws where there is none. */
  outcome: (seq: number) => string
  /** What landing a write asks of its row. */
  entry: (seq: number) => { key: string | null; audit: boolean } | undefined
  /** The row is applied and answered 200; `at` and `body` change when given. */
  applied: (
    seq: number,
    row: { at?: string; body?: string; answer: string | null },
  ) => void
  /** The oldest write still waiting after `seq`. */
  next: (seq?: number) => Kept | null
  /** Whether any write is waiting. */
  waiting: () => boolean
  /** Whether a write is waiting, or set aside for the next incarnation. */
  recovering: () => boolean
  /** Remove an answered write, unless it is kept as applied. */
  done: (seq: number) => void
  /** Set a waiting or running write aside, with why. */
  aside: (seq: number, why: string) => void
  /** Every write set aside and not audited waits again. */
  revived: () => void
  /** Keep a refused write, with why, never to be replayed. */
  dead: (seq: number, why: string) => void
  /** Whether a write is still waiting, running or set aside. */
  held: (seq: number) => boolean
  /** Every write waiting, running or set aside, oldest first. */
  unanswered: () => (Kept & { tries: number })[]
  /** Stored writes after `seq`, oldest first. */
  stored: (after: number, limit: number) => Stored[]
  /** Replace a row's body and answer where its state and body still stand. */
  rewrite: (
    was: { seq: number; state: string; body: string },
    body: string,
    answer: string | null,
  ) => boolean
  /** Drop the answer's parts. */
  unpart: (seq: number) => void
}
