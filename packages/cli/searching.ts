// The search tool's answer: the words' text hits and their meaning's, ranked
// together and said one line a row. Each half reads the store alone, so a
// host reading through two lanes runs them at once (./read_thread.ts), and
// the rows they rank are read and said where they are read: text a line
// never shows is never copied out, nor its read token hashed.

import type { Bundle, Graph } from '@yaks/graph'
import type { Search } from '@yaks/graph/tools'
import { and, eq, fields, list, present } from '@yaks/query'
import type { Hit } from '@yaks/fts'
import { meaningWords } from '@yaks/fts/term'
import type { MeaningHit } from '@yaks/host'

/** What the two halves found for some words. */
export type Found = { words: Hit[]; meaning: MeaningHit[] }

/** How many matches to weigh for an answer of `limit` hits: parts of one whole
 * fold into one, so more are weighed than are answered. */
export let wide = (limit: number): number => Math.max(30, limit * 3)

/** A search from how its literal and semantic halves find, each asked for
 * `count`, and how the best `limit` of what they found are said.
 *
 * ```ts
 * import { searching } from './searching.ts'
 * import { equal } from '@yaks/testing'
 *
 * let asked: [string, number, string][] = []
 * let search = searching(
 *   (words, count, semantic) =>
 *     (asked.push([words, count, semantic]), Promise.resolve({ words: [], meaning: [] })),
 *   (_, __, limit) => Promise.resolve([{ entity: { eid: `${limit}` } }]),
 * )
 * equal(await search('mossvale', { limit: 300 }), [{ entity: { eid: '100' } }])
 * equal(await search('mossvale', { limit: 0 }), [])
 * await search('aster end of life', { limit: 5 })
 * equal(asked, [
 *   ['mossvale', 300, 'mossvale'],
 *   ['aster end of life', 30, 'aster sunset'],
 * ])
 * ```
 */
export let searching = (
  find: (words: string, count: number, semantic: string) => Promise<Found>,
  say: (words: string, found: Found, limit: number) => Promise<Bundle[]>,
): Search =>
async (words, opts) => {
  let limit = Math.max(0, Math.min(100, Math.trunc(opts?.limit ?? 20)))
  if (!limit) return []
  return say(
    words,
    await find(words, wide(limit), meaningWords(words)),
    limit,
  )
}

/** The rows a search says lines of: every component they hold, except that
 * one with a computed property is only marked as held (`{}`). A line needs it
 * to say what kind a row is, never what it computes: `session.status` over
 * 128,000 entries took half a second of each search that found that session.
 * A searched or titled component is read whole all the same. */
export let lined = async (
  graph: Pick<Graph, 'vocab' | 'get' | 'read'>,
  eids: string[],
): Promise<Bundle[]> => {
  if (!eids.length) return []
  let { vocab } = graph
  let marked = vocab.all.filter((comp) => {
    let props = vocab.props(comp).map((p) => vocab.prop(comp, p)!)
    return props.some((p) => p.computed) &&
      !vocab.comp(comp)?.search?.length &&
      !props.some((p) => p.search || p.prop == 'title')
  })
  let [rows, ...worn] = await Promise.all([
    graph.get(eids, vocab.all.filter((comp) => !marked.includes(comp))),
    ...marked.map((comp) =>
      graph.read(and(
        eq('entity.eid', list(...eids)),
        present(comp),
        fields('entity.eid'),
      ))
    ),
  ])
  let wearing = worn.map((held) => new Set(held.map((b) => b.entity.eid)))
  return rows.map((b) => ({
    ...b,
    ...Object.fromEntries(
      marked.filter((_, i) => wearing[i].has(b.entity.eid)).map((c) => [c, {}]),
    ),
  }))
}
