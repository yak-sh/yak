import { line } from '@yaks/query'
import type { Rule } from '@yaks/store/mover'

/** The directory's journaled values, become versions. Rehearsal only: it goes
 * live, its mark in `BOUNDARIES`, once the directory has a recovery point
 * (T-10253), since older code would read a later change without its value. */
export let journalRule: Rule = {
  mark: 'yak/store/journal-versions/1',
  stores: 'directory',
  find: line`._change`,
  move: () => [],
  work: (m, was, n, now) => {
    if (!m.journal) throw new Error('a store mover must lend its journal')
    let { after, changes, done } = m.journal(Number(was?.past ?? 0), n)
    return {
      moved: (was?.moved ?? 0) + changes,
      at: now,
      past: String(after),
      ...done ? { done: now } : {},
    }
  },
}
