/** Compose navigation search from page listings and full-text searches. @module */
import { type Clock, sleep, system } from '@yaks/fp'
import { matches } from './search.ts'

/** A link the caller may follow. Keywords are aliases, never displayed. */
export type Destination = {
  title: string
  href: string
  group: string
  keywords?: string
  /** Only list this destination when the query names this action. */
  action?: string
}

/** A source can still answer from the stores that were available. */
export type Results = Destination[] | { rows: Destination[]; partial: true }

/** A page or plugin can list destinations once per opening, or search
 * on demand. A full-text match need not repeat the words in its title. */
export type Source =
  | { list: () => Results | Promise<Results> }
  | { find: (q: string, signal: AbortSignal) => Promise<Results> }

/** Show immediate matches, then replace them as more sources answer. */
export type Search = (
  query: string,
  signal: AbortSignal,
  show: (results: Destination[]) => void,
) => Promise<void | 'partial'>

let score = (q: string, row: Destination) => {
  let title = row.title.toLowerCase()
  if (!q || title == q) return 0
  if (title.startsWith(q)) return 1
  if (matches(q, title)) return 2
  if (matches(q, title, row.group)) return 3
  return 4
}

/** Favor a name over a mention, retaining provider order among ties. */
export let ranked = (query: string, rows: Destination[]): Destination[] => {
  let q = query.toLowerCase().trim()
  let seen = new Set<string>()
  return rows.map((row) => ({ row, rank: score(q, row) }))
    .sort((a, b) => a.rank - b.rank)
    .flatMap(({ row }) => {
      if (seen.has(row.href)) return []
      seen.add(row.href)
      return [row]
    }).slice(0, 40)
}

/** The palette calls this factory on each opening. Search the lists already
 * available synchronously. Merge later answers in declaration order. */
export let jump = (
  sources: Source[],
  clock: Clock = system,
): () => Search =>
() => {
  let catalog: (Results | Promise<Results> | undefined)[] = sources
    .map((source, i) => {
      if ('find' in source) return
      let rows = source.list()
      if (!('then' in rows)) return rows
      return rows.then((all) => catalog[i] = all)
    })
  return async (query, signal, show) => {
    let q = query.trim()
    let words = q.toLowerCase().split(/\s+/)
    let found: Destination[][] = []
    let partial = false
    let unpack = (answer: Results) => {
      if (Array.isArray(answer)) return answer
      partial = true
      return answer.rows
    }
    let draw = () => {
      if (!signal.aborted) show(ranked(q, found.flat()))
    }
    let filter = (rows: Destination[]) =>
      rows.filter((r) =>
        (!r.action || words.includes(r.action.toLowerCase())) &&
        matches(q, r.title, r.group, r.keywords)
      )
    let pending = sources.map(async (source, i) => {
      if ('find' in source) {
        if (!q) return
        await sleep(120, signal, clock)
        if (signal.aborted) return
        found[i] = unpack(await source.find(q, signal))
      } else {
        let list = catalog[i]!
        if (!('then' in list)) {
          found[i] = filter(unpack(list))
          return
        }
        found[i] = filter(unpack(await list))
      }
      draw()
    })
    draw()
    let results = await Promise.allSettled(pending)
    let failed = results.find((r) => r.status == 'rejected')
    if (failed) throw failed.reason
    if (partial) return 'partial'
  }
}
