// What the store mover answers about a store (@yaks/store/mover, D-45640):
// the stores a sweep asks, where each rule stands in one, and what a
// rehearsal of it found.

import {
  type Mark,
  type Rehearsal,
  type Standing,
  tallied,
} from '@yaks/store/mover'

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
      ...sum.found || page.found
        ? { found: tallied(sum.found, page.found) }
        : {},
      ...page.failed ? { failed: page.failed } : {},
      ...page.past && page.past != from ? { past: page.past } : {},
    }
  }
  return all ? { ...first, rules: [all] } : first
}

/** One store a sweep asks: its name, what a person calls it, and its kind
 * where it is not an app's. */
export type Swept = { store: string; at: string; kind?: 'directory' | 'git' }
