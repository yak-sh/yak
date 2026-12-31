// `words_cited` (./vocab.json): a task, a commit or a comment on a task that
// names the graph's person and quotes them cites the words where they said
// them. The quote is then no longer the only tie between the work and the
// words, so whoever reads the work, or changes what it built, finds them.
import { linking } from '@yaks/edge'
import type { Handlers } from '@yaks/effects'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { MEMORY } from './comp.ts'
import { quotedIn } from './quoted.ts'
import { words } from './recall.ts'

type Reads = Pick<Graph, 'vocab' | 'read' | 'get'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''

// A quote of fewer words than this counts only within RECENT ms of being said.
let SHORT = 6
let DAY = 24 * 60 * 60_000
let RECENT = 2 * DAY

/** How far back a new quote's words are looked for (ms). */
export let BACK: number = 30 * DAY

let flat = (s: string) =>
  s.replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ').trim()

/** One thing a person said: the entity holding it, when, and its words with
 * their wrapping and quote marks evened out. */
export type Spoken = { eid: Eid; at: string; words: string }

/** What `person` said after `since`, newest first: one read, compared in
 * memory, since a search for each quote in a text took seconds. */
export let spokenBy = async (
  g: Reads,
  person: Eid,
  since: string,
): Promise<Spoken[]> => {
  let kinds = ['entry', 'comment', MEMORY].filter((c) => g.vocab.comp(c))
  let homes = ['content', 'doc'].filter((c) => g.vocab.comp(c))
  let rows = await Promise.all(kinds.map((kind) =>
    g.read(
      line`.${kind}&.created.by=${person}&.created.at>${since}&.fields=${[
        'created.at',
        ...homes.map((c) => `${c}.body`),
      ]}`,
    )
  ))
  return [...new Map(rows.flat().map((b) => [b.entity.eid, b])).values()]
    .map((b) => ({
      eid: b.entity.eid,
      at: str(comp(b, 'created').at),
      words: flat(words(b)),
    }))
    .filter((s) => s.words)
    .sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Which of `said` (newest first) a text written at `until` quotes. A few words
 * are also a label or an error message, which anyone says at any time, so a
 * short quote is the person's only where they had just said it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let said = [{ eid: 'e', at: '2026-01-01T00:00:00Z', words: 'make the dot green please' }]
 * equal(quotesFrom('Ada: "make the dot green"', said, '2026-01-02T00:00:00Z'), ['e'])
 * equal(quotesFrom('Ada: "make the dot green"', said, '2026-03-02T00:00:00Z'), [])
 * ```
 */
export let quotesFrom = (
  text: string,
  said: Spoken[],
  until: string,
): Eid[] => {
  let end = Date.parse(until)
  let found = new Map<Eid, string>()
  for (let quote of quotedIn(text).map(flat)) {
    if ([...found.values()].some((s) => s.includes(quote))) continue
    let short = quote.split(' ').length < SHORT
    let at = said.find((s) =>
      s.words.includes(quote) && !(Date.parse(s.at) > end) &&
      !(short && Date.parse(s.at) < end - RECENT)
    )
    if (at) found.set(at.eid, quote)
  }
  return [...found.keys()]
}

/** The links `row` owes to what `person` said that it quotes: from the task a
 * comment is on, else from the row itself. Text that does not name them quotes
 * somebody else. `said` is what they said, read where absent. */
export let citing = async (
  g: Reads,
  row: Bundle,
  person: Eid,
  said?: Spoken[],
): Promise<Bundle[]> => {
  if (str(comp(row, 'created').by) == person) return []
  let text = textOf(row)
  if (!quotedIn(text).length) return []
  let [who] = await g.get([person], ['doc'])
  let name = str(comp(who, 'doc').title).trim().split(/\s+/)[0]
  if (!name || !text.toLowerCase().includes(name.toLowerCase())) return []
  let from = str(comp(row, 'comment').target) || row.entity.eid
  let until = str(comp(row, 'updated').at) || str(comp(row, 'created').at)
  if (!until) return []
  let found = quotesFrom(
    text,
    said ?? await spokenBy(
      g,
      person,
      new Date(Date.parse(until) - BACK).toISOString(),
    ),
    until,
  )
  if (!found.length) return []
  let had = new Set(
    (await g.read(line`.cites&.edge.from=${from}&?edge`))
      .map((b) => str(comp(b, 'edge').to)),
  )
  return linking(from, 'cites', found.filter((to) => !had.has(to)))
}

let textOf = (row: Bundle): string =>
  [
    comp(row, 'doc').title,
    comp(row, 'doc').body,
    comp(row, 'commit').message,
  ].map(str).filter(Boolean).join('\n\n')

/** The code behind `words_cited`, for a graph whose config names its person. */
export let effects = (
  host: { graph: Graph; config: { person?: string } },
): Handlers => ({
  words_cited: async (event, _tx, write) => {
    let named = host.config.person
    if (!named) return
    let g = host.graph
    let person = (await g.address([named])).get(named) ?? named
    let [row] = await g.get([event.entity.eid])
    if (!row || row.tombstone) return
    let links = await citing(g, row, person)
    if (links.length) await write(links)
  },
})
