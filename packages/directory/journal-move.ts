import { PLATFORM_STORE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { type Rule, tallied } from '@yaks/store/mover'

/** The directory's journaled values, become versions (T-10253). Its mark is in
 * `BOUNDARIES`, since older code would read a later change without its value. */
export let journalRule: Rule = {
  mark: 'yak/store/journal-versions/1',
  stores: 'directory',
  live: 'all',
  versions: true,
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

/** The recorded values `journalRule` left behind, removed where the versions
 * say the same (@yaks/journal `shed`); any other stays, counted by why. Only
 * rehearsed: T-10254 decides when it goes live, and what becomes of the rest.
 * Every store is asked, since any may have the table, but only the directory's
 * rows are removed. */
export let valuesRule: Rule = {
  mark: 'yak/store/journal-values/1',
  find: line`._change`,
  count: (m) => m.values?.count() ?? 0,
  move: () => [],
  work: (m, was, n, now) => {
    if (!m.values) throw new Error('a store mover must lend its values')
    let count = m.values.count()
    let stamp = { moved: was?.moved ?? 0, at: now }
    if (!count) {
      return {
        ...stamp,
        found: tallied(was?.found, count == null ? {} : { 'empty table': 1 }),
        done: now,
      }
    }
    if (m.context?.store != PLATFORM_STORE) {
      return { ...stamp, found: { 'rows left alone': count }, done: now }
    }
    // Rows this small go ten times as many to a batch.
    let page = m.values.shed(Number(was?.past ?? 0), n * 10)
    return {
      moved: stamp.moved + page.removed,
      at: now,
      past: String(page.after),
      found: tallied(was?.found, page.found),
      ...page.done ? { done: now } : {},
    }
  },
}
