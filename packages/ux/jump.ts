/** Compose navigation search from page listings and full-text searches. @module */
import { snippet } from '@yaks/graph/hit'
import { type Clock, sleep, system } from '@yaks/fp'
import { keywords, named } from '@yaks/fts/term'
import { prepare, type Terms } from '@yaks/fts/terms'

/** A selection a host can remember for one person. */
export type Choice = { href: string; q: string; at: string }

/** A link the caller may follow. Keywords are aliases, never displayed. */
export type Destination = {
  title: string
  /** A location, description or excerpt. Use the kit's match markers for hits. */
  subtitle?: string
  href: string
  group: string
  keywords?: string
  /** A match only in the body belongs with excerpts, below shortcuts. */
  content?: string
  /** A shortcut can open in place. Return false to follow the href instead. */
  run?: () => boolean | void
  /** Group indexed content below the shortcuts. */
  fullText?: boolean
  /** The same page or action may be available in several spaces. */
  family?: string
  space?: { slug: string; title: string }
  /** Match on the full text before it was cut to an excerpt. */
  rank?: number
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

let fields = (row: Destination) => [
  row.title,
  row.group,
  row.subtitle?.replaceAll('\x01', '').replaceAll('\x02', ''),
  row.keywords,
]

/** Search a catalog using the same terms as the full-text sources. */
export let listed = (query: string, rows: Destination[]): Destination[] => {
  let { words, rank } = prepare(query)
  let actions = words.join(' ').split(/\s+/)
  return rows.flatMap((r) => {
    if (r.action && !actions.includes(r.action.toLowerCase())) return []
    // A partial match in a location alone would include every page in it.
    let match = rank(...fields(r))
    if (match < 2) return [r]
    if (r.content && rank(...fields(r), r.content) < 2) {
      return [{
        ...r,
        fullText: true,
        subtitle: snippet(r.content, words, { before: 10 }),
      }]
    }
    return !r.action && match == 2 && rank(r.title) == 2 ? [r] : []
  })
}

let score = (terms: Terms, name: string, row: Destination) => {
  let title = row.title.toLowerCase()
  if (!name || title == name) return 0
  let rank = row.rank ?? terms.rank(...fields(row))
  let place = title.startsWith(name)
    ? 1
    : terms.matches(title)
    ? 2
    : terms.matches(title, row.group)
    ? 3
    : 4
  return rank * 4 + place
}

/** A host knows which links are aliases and which space is open. */
export type Preferences = {
  key?: (href: string) => string
  current?: () => string | undefined
  choices?: () => Promise<Choice[]>
}

type Context = {
  key?: (href: string) => string
  current?: string
  choices?: Choice[]
  now?: number
  spaces?: Map<string, string>
}

// Choices can reorder permitted destinations, never add one. Halve the
// weight of a selection each month. A similar query counts more.
let history = (name: string, { choices = [], now = Date.now() }: Context) => {
  let scores = new Map<string, number>()
  for (let { href, q, at } of choices) {
    let age = Math.max(0, now - Date.parse(at))
    let related = q && name && (name.startsWith(q) || q.startsWith(name))
    let weight = (related ? 4 : 1) * 2 ** (-age / (30 * 86400000))
    scores.set(href, (scores.get(href) ?? 0) + weight)
  }
  return scores
}

type Hit = { row: Destination; rank: number; weight: number }

/** Choose a single destination for each shortcut. A space named in the
 * query takes precedence over the open space, then past selections. */
export let ranked = (
  query: string,
  rows: Destination[],
  context: Context = {},
): Destination[] => {
  let terms = prepare(query)
  let name = terms.words.join(' ')
  let scores = history(name, context)
  let best = new Map<string, Hit>()
  for (let row of rows) {
    let key = context.key?.(row.href) ?? row.href
    let rank = score(terms, name, row)
    let old = best.get(key)
    if (
      !old || rank < old.rank ||
      (rank == old.rank && (row.run && !old.row.run ||
        row.subtitle && !old.row.subtitle))
    ) best.set(key, { row, rank, weight: scores.get(key) ?? 0 })
  }
  let use = new Map<string, number>()
  let names = keywords(query).map((w) => named(w).toLowerCase()).filter(Boolean)
  for (let [href, weight] of scores) {
    let slug = context.spaces?.get(href) ?? best.get(href)?.row.space?.slug
    if (slug) use.set(slug, (use.get(slug) ?? 0) + weight)
  }
  let preferred = ({ row: { space } }: Hit) => {
    if (!space) return 0
    if (
      names.some((n) =>
        space.slug == n ||
        space.title.toLowerCase().split(/\s+/).includes(n)
      )
    ) return Infinity
    return space.slug == context.current
      ? Number.MAX_VALUE
      : use.get(space.slug) ?? 0
  }
  let hits = new Map<string, Hit>()
  for (let [href, hit] of best) {
    let key = hit.row.family ?? href
    let old = hits.get(key)
    if (
      !old || preferred(hit) > preferred(old) ||
      preferred(hit) == preferred(old) && (hit.rank < old.rank ||
          hit.rank == old.rank && hit.weight > old.weight)
    ) {
      hits.set(key, hit)
    }
  }
  return [...hits.values()]
    .sort((a, b) =>
      Number(!!a.row.fullText) - Number(!!b.row.fullText) ||
      a.rank - b.rank ||
      Number(!!name && !!b.row.run) - Number(!!name && !!a.row.run) ||
      b.weight - a.weight
    )
    .slice(0, 40).map(({ row }) => row)
}

/** The palette calls this factory on each opening. Search the lists already
 * available synchronously. Merge later answers in declaration order. */
export let jump = (
  sources: Source[],
  clock: Clock = system,
  prefs: Preferences = {},
): () => Search =>
() => {
  let spaces = new Map<string, string>()
  let context: Context = {
    key: prefs.key,
    current: prefs.current?.(),
    now: clock.now(),
    spaces,
  }
  let catalogued = (answer: Results) => {
    for (let { space, href } of Array.isArray(answer) ? answer : answer.rows) {
      if (space) spaces.set(prefs.key?.(href) ?? href, space.slug)
    }
    return answer
  }
  let choices = prefs.choices?.().then((rows) => {
    context.choices = rows
  })
  let catalog: (Results | Promise<Results> | undefined)[] = sources
    .map((source, i) => {
      if ('find' in source) return
      let rows = source.list()
      if (!('then' in rows)) return catalogued(rows)
      return rows.then((all) => catalog[i] = catalogued(all))
    })
  return async (query, signal, show) => {
    let q = query.trim()
    let found: Destination[][] = []
    let partial = false
    let unpack = (answer: Results) => {
      if (Array.isArray(answer)) return answer
      partial = true
      return answer.rows
    }
    let draw = () => {
      if (!signal.aborted) show(ranked(q, found.flat(), context))
    }
    let pending = sources.map(async (source, i) => {
      if ('find' in source) {
        if (!q) return
        await sleep(120, signal, clock)
        if (signal.aborted) return
        found[i] = unpack(await source.find(q, signal))
      } else {
        let list = catalog[i]!
        if (!('then' in list)) {
          found[i] = listed(q, unpack(list))
          return
        }
        found[i] = listed(q, unpack(await list))
      }
      draw()
    })
    if (choices && !context.choices) pending.push(choices.then(draw))
    draw()
    let results = await Promise.allSettled(pending)
    let failed = results.find((r) => r.status == 'rejected')
    if (failed) throw failed.reason
    if (partial) return 'partial'
  }
}
