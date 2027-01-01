// An independent copy of query bodies, held in memory. The caller owns
// fallback, fills and the authoritative directory mutation.
//
// A fence holds in memory. `begin` raises it before it answers, and the
// directory commits only after that answer, so every read the copy answers
// once the write commits sees the fence. Saving the fence would hold
// `begin`'s answer until the save is durable (Durable Objects' output gate,
// about 60 ms), so only a ceiling is saved: no fence above it was ever
// granted, and it is raised LEASE fences at a time.
// A restarted copy has lost which fences it granted and every body, so it
// stands fenced at its ceiling and serves again only once the directory
// settles it, holding no fence (directory-copy.ts `mend`), or a committed
// read at the ceiling finishes it.
//
// A fence that stays up past PAUSED is a directory the runtime has stopped
// running (Cloudflare pauses an object now and then, for minutes: 2026-12-11
// 12:56 UTC, 160 s). The copy then answers from the revision it held before
// the fence, which it kept aside at `begin` (its standing answers). That
// keeps read-your-writes because the directory answers nobody at a revision
// until the copy has lowered its fence there (directory-copy.ts `lowered`):
// while the fence stands, no caller has been told what the fenced write did,
// so a read answered from the revision before it is a read that came first.
// A copy told of a newer committed revision any other way drops them.
//
// A write that can withdraw access (a seat, a grant, a session, an app's
// visibility) keeps none of this: it can commit and then never be confirmed,
// and an answer from before it would admit whoever it shut out. Its `begin`
// says `withheld` (fence.ts `keeps`): before the directory commits, every kept
// answer is dropped and the ones set aside answer nobody, however long the
// fence stands, so a read waits for the directory. They serve again only once
// the directory says the write rolled back.
//
// Every write's fence empties the copy, and the directory writes every few
// seconds, so most keys are cold when the runtime stops running it: on
// 2026-12-11 at 22:07 UTC it ran nothing for 148 s, the copy held almost
// none of the rows Site routes by, and every page those rows route waited
// out its deadline. So the copy also keeps each key's last answer, at the
// revision it was taken at, through standing fences (`kept`), for KEPT. It
// is no authority: a public read asks for it only once the directory has
// answered nobody for PAUSED (directory-copy.ts `publicDirectory`).

import { type Clock, system } from '@yaks/fp'

/** What survives a restart: no fence above `ceiling` was ever granted. */
export type ServingCopyState = { ceiling: number }

/** How many fences one saved ceiling grants. */
export let LEASE = 1000

/** Synchronous, atomic snapshot storage, owned by one ServingCopy instance. */
export type ServingCopyPersistence = {
  read(): ServingCopyState | undefined
  write(state: ServingCopyState): void
}

export type ServingCopyOptions = {
  persistence: ServingCopyPersistence
  /** Insertion-order bound, at most 1000. Defaults to 1000. */
  maxAnswers?: number
  /** Measures how long a fence has stood. */
  clock?: Pick<Clock, 'now'>
}

/** How long a fence stands before the copy answers from the revision before
 * it: as long as a write's turn may be held (@yaks/fp `turns`), far past any
 * write the directory runs. */
export let PAUSED = 5_000

/** How long a key's last answer stays kept after the copy took it. */
export let KEPT = 10 * 60_000

/**
 * The revision a copy the directory fences no longer stands at, once it fences
 * another one (directory-copy.ts `handover`): `begin(RETIRED - 1)` blocks it
 * there, as the copy on any code begins, and no write commits under it, no
 * finish or settle lowers it and no fill matches it. A Worker still reading
 * it is answered by the directory alone.
 */
export let RETIRED = Number.MAX_SAFE_INTEGER

/** A cold or fenced copy cannot supply an answer. */
export class ServingCopyUnavailable extends Error {
  readonly status = 503
  constructor() {
    super('Serving copy unavailable')
    this.name = 'ServingCopyUnavailable'
  }
}

/**
 * What becomes of the answers a fence goes up over. `true`: they answer once
 * it has stood past PAUSED, and again if its write rolls back. `'withheld'`:
 * only if it rolls back. `false`: never.
 */
export type Standing = boolean | 'withheld'

export class ServingCopy {
  #revision: number
  #blocked: boolean
  #ceiling: number
  #answers = new Map<string, string>()
  #units = 0
  #maxAnswers: number
  // The answers of the revision a fence went up over, and when it went up.
  #standing:
    | { revision: number; answers: Map<string, string>; withheld: boolean }
    | null = null
  #fencedAt = 0
  #clock: Pick<Clock, 'now'>
  // Each key's last answer and when it was taken, through fences (`kept`).
  #kept = new Map<string, { revision: number; body: string; at: number }>()
  #keptUnits = 0

  constructor(private readonly options: ServingCopyOptions) {
    this.#maxAnswers = options.maxAnswers ?? 1000
    this.#clock = options.clock ?? system
    if (
      !Number.isInteger(this.#maxAnswers) || this.#maxAnswers < 1 ||
      this.#maxAnswers > 1000
    ) {
      throw new RangeError('maxAnswers must be an integer between 1 and 1000')
    }
    this.#ceiling = options.persistence.read()?.ceiling ?? 0
    this.#revision = this.#ceiling
    // A copy that never granted a fence has none to lose.
    this.#blocked = this.#ceiling > 0
  }

  /** Capture before a fill; bootstrap fills use revision zero. */
  get revision(): number {
    return this.#revision
  }

  /**
   * Raise the fence before the directory commits a mutation with this
   * revision. A fence above the saved ceiling saves a new one first; a failure
   * to save must abort that mutation, and this instance stays blocked. The
   * fence is newer than what the directory says it has committed too, so a
   * copy left behind it still grants a fence the commit accepts.
   */
  begin(committed = 0, standing: Standing = true): number {
    let revision = Math.max(this.#revision, committed) + 1
    if (!Number.isSafeInteger(revision)) {
      throw new RangeError('Serving copy revision exhausted')
    }
    // An open copy holds its revision committed: its answers stand aside
    // while the fence is up. A copy fenced already keeps the ones it set
    // aside, and none stand once the directory has committed past them or
    // the copy is retired.
    if (!this.#blocked) {
      this.#standing = standing
        ? { revision: this.#revision, answers: this.#answers, withheld: false }
        : null
      this.#fencedAt = this.#clock.now()
      this.#answers = new Map()
    }
    if (
      !standing || (this.#standing?.revision ?? Infinity) < committed ||
      revision == RETIRED
    ) this.#standing = null
    if (standing !== true) {
      if (this.#standing) this.#standing.withheld = true
      this.#kept.clear()
      this.#keptUnits = 0
    }
    this.#revision = revision
    this.#blocked = true
    this.#clear()
    this.#cover(revision)
    return this.#revision
  }

  #cover(revision: number): void {
    if (revision > this.#ceiling) {
      let ceiling = Math.min(revision + LEASE, RETIRED)
      this.options.persistence.write({ ceiling })
      this.#ceiling = ceiling
    }
  }

  /**
   * The directory committed this revision. Only the latest mutation may
   * unblock; bodies are filled separately. Null where the copy is past the
   * revision already, under a newer fence: that fence stays up, and the
   * answers set aside from before this revision answer nobody again.
   */
  finish(revision: number): boolean | null {
    if (this.#retired || revision > this.#revision) return false
    if (revision < this.#revision) {
      if (this.#standing && this.#standing.revision < revision) {
        this.#standing = null
      }
      return null
    }
    this.#blocked = false
    this.#standing = null
    return true
  }

  /**
   * A mutation that raised this fence has ended and the directory says which
   * revision it holds committed. The mutation's own revision committed (its
   * finish was lost): finish it. Otherwise it rolled back and changed
   * nothing, so the committed revision still stands: serve at it again. A
   * newer fence is never touched, and nothing here is a lease: bodies were
   * cleared by begin and refill from the directory.
   */
  settle(revision: number, committed: number): boolean {
    if (revision !== this.#revision || this.#retired) return false
    if (committed > revision) {
      this.#blocked = true
      this.#standing = null
      this.#clear()
      this.#cover(committed)
      this.#revision = committed
      this.finish(committed)
      return true
    }
    // An open copy at another revision than the directory's committed one
    // serves nothing a read can confirm: it moves to the committed revision.
    if (!this.#blocked) {
      if (committed === revision) return true
      this.#clear()
      this.#revision = committed
      return true
    }
    if (committed === revision) {
      this.finish(revision)
      return true
    }
    // Rolled back to the revision its answers stood aside at: they stand.
    let standing = this.#standing
    this.#standing = null
    this.#revision = committed
    this.#blocked = false
    if (standing?.revision === committed) {
      for (let [key, body] of standing.answers) this.put(committed, key, body)
    }
    return true
  }

  // A copy begun at the last revision is retired (`RETIRED`).
  get #retired(): boolean {
    return this.#revision == RETIRED
  }

  #clear(): void {
    this.#answers.clear()
    this.#units = 0
  }

  #drop(key: string, body: string): void {
    this.#answers.delete(key)
    this.#units -= key.length + body.length
  }

  /**
   * Accept only a current, unblocked fill. Replacement refreshes insertion order;
   * eviction removes the oldest fill, never registers a cold key.
   */
  put(revision: number, key: string, body: string): boolean {
    if (this.#blocked || revision !== this.#revision) return false
    let previous = this.#answers.get(key)
    // Directory answers can be listings. Bound UTF-16 code units as well as
    // keys (at most 2 MiB UTF-8 total); oversized listings stay directory-only.
    let units = key.length + body.length
    if (units > 64 * 1024) return false
    this.#keep(revision, key, body)
    if (previous === body) return true
    if (previous !== undefined) this.#drop(key, previous)
    this.#answers.set(key, body)
    this.#units += units
    let oldest = this.#answers.entries()
    while (this.#answers.size > this.#maxAnswers || this.#units > 512 * 1024) {
      let [key, body] = oldest.next().value!
      this.#drop(key, body)
    }
    return true
  }

  // The newest answer for a key, bounded as the answers are.
  #keep(revision: number, key: string, body: string): void {
    let was = this.#kept.get(key)
    if (was) {
      this.#kept.delete(key)
      this.#keptUnits -= key.length + was.body.length
    }
    this.#kept.set(key, { revision, body, at: this.#clock.now() })
    this.#keptUnits += key.length + body.length
    let oldest = this.#kept.entries()
    while (this.#kept.size > this.#maxAnswers || this.#keptUnits > 512 * 1024) {
      let [key, { body }] = oldest.next().value!
      this.#kept.delete(key)
      this.#keptUnits -= key.length + body.length
    }
  }

  /**
   * The last answer the copy took for `key` within KEPT, at the revision it
   * was taken at, unless a write that may withdraw access has fenced since:
   * what stands in for a directory that has answered nobody for a while. A
   * retired copy keeps none.
   */
  kept(key: string): { revision: number; body: string } | null {
    let kept = this.#kept.get(key)
    if (!kept || this.#retired || this.#clock.now() - kept.at > KEPT) {
      return null
    }
    return { revision: kept.revision, body: kept.body }
  }

  /** No fallback, registration, timers or recomputation on reads. */
  get(key: string): string {
    return this.read(key).body
  }

  // The standing answers, once their fence has stood past PAUSED.
  get #paused() {
    return this.#blocked && this.#standing && !this.#standing.withheld &&
        this.#clock.now() - this.#fencedAt >= PAUSED
      ? this.#standing
      : null
  }

  /** Serving authority, checked even for a warm directory response. */
  valid(revision: number): boolean {
    return this.current(revision) || this.#paused?.revision === revision
  }

  /** The revision still open, with no fence up. */
  current(revision: number): boolean {
    return !this.#blocked && revision === this.#revision
  }

  read(key: string): { revision: number; body: string } {
    let answers = this.#blocked ? this.#paused?.answers : this.#answers
    let revision = this.#blocked ? this.#paused?.revision : this.#revision
    let body = answers?.get(key)
    if (body === undefined) throw new ServingCopyUnavailable()
    return { revision: revision!, body }
  }

  /** Only a read of the committed matching directory epoch can recover a
   * lost finish. A precommit or delayed response has an older epoch. */
  publish(revision: number, key: string, body: string): boolean {
    if (revision !== this.#revision) return false
    this.finish(revision)
    return this.put(revision, key, body)
  }

  /** Many answers, each said as {@link publish} says it. */
  publishes(answers: [number, string, string][]): boolean[] {
    return answers.map(([revision, key, body]) =>
      this.publish(revision, key, body)
    )
  }
}
