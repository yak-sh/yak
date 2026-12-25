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
  /** Where a rehearsal its bound cut short goes on from. */
  past?: string
}

/** A store's rehearsal, of every rule or the one `rule` marks, through `ask`,
 * which posts a path to it. A store rehearses one rule a request and names the
 * `next`, so its other callers are answered between them. One its bound cut
 * short says where it goes on from (`past`), which a caller asks for next
 * ({@link walked}). A refusal is answered as it came. */
export let rehearsal = async (
  ask: (path: string) => Promise<Response>,
  rule?: string | null,
  past?: string | null,
): Promise<Response> => {
  let rules: Rehearsal[] = []
  for (let mark = rule;;) {
    let r = await ask(
      '/move?rehearse=1' + (mark ? `&rule=${encodeURIComponent(mark)}` : '') +
        (mark && past ? `&past=${encodeURIComponent(past)}` : ''),
    )
    if (!r.ok) return r
    let said = await r.json() as {
      store: string
      rules: Rehearsal[]
      next?: Mark
    }
    rules.push(...said.rules)
    if (rule || !said.next) return Response.json({ store: said.store, rules })
    mark = said.next
  }
}

/** One rule rehearsed to its end, a request at a time with `pause` awaited
 * between them, so the store's callers are answered. It ends where a page
 * fails, or moves the walk no further: what is left then waits on pages a
 * rehearsal rolled back. */
export let walked = async <A extends { rules: (Rehearsal | Standing)[] }>(
  ask: (past?: string) => Promise<A>,
  pause: () => Promise<void>,
): Promise<A> => {
  let first = await ask()
  let all = first.rules[0] as Rehearsal | undefined
  while (all?.past && !all.failed) {
    let from: string = all.past
    await pause()
    let page = (await ask(from)).rules[0] as Rehearsal | undefined
    if (!page) break
    let { past: _, ...sum } = all
    all = {
      ...sum,
      moved: sum.moved + page.moved,
      batches: sum.batches + page.batches,
      ...page.failed ? { failed: page.failed } : {},
      ...page.past && page.past != from ? { past: page.past } : {},
    }
  }
  return all ? { ...first, rules: [all] } : first
}

/** One store a sweep asks: its name, what a person calls it, and its kind
 * where it is not an app's. */
export type Swept = { store: string; at: string; kind?: 'directory' | 'git' }
