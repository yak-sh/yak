/**
 * What a tally says, ranked: the rankings the Spend page draws and
 * `spend_show` writes out, from one function so the two never disagree. Each
 * ranking is a tally's rows costliest first, with the numbers beside each
 * row's dollars. Pure, for the page and the report.
 *
 * @module
 */
import { ranked, type Rows, type Spend } from './tally.ts'
import { harness, tokens } from './words.ts'

/** A number beside a row's dollars, and how it reads. */
export type Head = [name: string, kind: 'tokens' | 'count']

/** One ranking of a tally. */
export type Ranking = {
  row: Rows
  title: string
  sub: string
  heads: Head[]
  rows: { key: string; dollars: number; cells: number[] }[]
}

let sum = (ns: number[]) => ns.slice(0, 4).reduce((a, b) => a + b, 0)

// Each ranking: its row, words, how many rows it shows, where its dollars are
// and what is beside them.
let SHAPES: [
  Rows,
  string,
  string,
  number,
  number,
  Head[],
  (ns: number[]) => number[],
][] = [
  [
    'parts',
    'What the context was made of',
    'Each part of what the requests carried, at what it cost as it was paid: read from the cache, written to it, sent fresh, or generated. A part is paid for on every request it rides in. The totals are measured; the split across parts is estimated from their sizes. `unseen` is what a provider sent but its log never shows, such as its own system prompt.',
    30,
    4,
    [['read', 'tokens'], ['written', 'tokens'], ['fresh', 'tokens'], [
      'generated',
      'tokens',
    ]],
    (ns) => ns.slice(0, 4),
  ],
  [
    'harnesses',
    'Harnesses',
    'Which program ran the agent loop that made each request: our own, or a provider’s CLI whose transcript it was read from.',
    Infinity,
    4,
    [['requests', 'count'], ['tokens', 'tokens']],
    (ns) => [ns[5], sum(ns)],
  ],
  [
    'sessions',
    'Sessions',
    'Each session by what its requests cost; a subagent is a session of its own.',
    15,
    1,
    [['requests', 'count'], ['tokens', 'tokens']],
    (ns) => [ns[2], ns[0]],
  ],
  [
    'tasks',
    'Tasks',
    'Each session split evenly across the tasks it claimed, commented on, filed or finished, and a subagent across the tasks its brief names, else as the session that started it.',
    15,
    1,
    [['tokens', 'tokens']],
    (ns) => [ns[0]],
  ],
  [
    'entries',
    'Entries carried most',
    'What one entry of a transcript cost as it was carried, request after request.',
    10,
    1,
    [['tokens', 'tokens']],
    (ns) => [ns[0]],
  ],
  [
    'models',
    'Models',
    'At the price the provider reported, else at the model’s list price.',
    Infinity,
    4,
    [['requests', 'count'], ['tokens', 'tokens']],
    (ns) => [ns[5], sum(ns)],
  ],
]

/**
 * A tally's rankings, each its costliest rows: `top` of each where given,
 * else as many as the page shows. `only` keeps the rankings it names.
 *
 * ```ts
 * import { breakdown } from './breakdown.ts'
 * import { empty } from './tally.ts'
 * import { equal } from '@yaks/testing'
 *
 * let s = { ...empty('2026-10-20'), parts: { input: [0, 0, 9, 0, 2], skills: [5, 0, 0, 0, 1] },
 *   sessions: { a: [9, 1, 2], b: [5, 2, 1] } }
 * let [parts, sessions] = breakdown(s, { top: 1, only: ['parts', 'sessions'] })
 * equal(parts.rows, [{ key: 'input', dollars: 2, cells: [0, 0, 9, 0] }])
 * equal(sessions.rows, [{ key: 'b', dollars: 2, cells: [1, 5] }])
 * ```
 */
export let breakdown = (
  s: Spend,
  o: { top?: number; only?: Rows[] } = {},
): Ranking[] =>
  SHAPES.filter(([row]) => !o.only || o.only.includes(row)).map((
    [row, title, sub, shows, at, heads, beside],
  ) => ({
    row,
    title,
    sub,
    heads,
    rows: ranked(s[row], at).slice(0, o.top ?? shows).map(([key, ns]) => ({
      key,
      dollars: ns[at] ?? 0,
      cells: beside(ns),
    })),
  }))

/** What a row is called where its key is no entity: a part by its own name, a
 * harness by what it is called. An entity's row is named from the graph. */
export let plain = (row: Rows, key: string): string | undefined =>
  row == 'parts' ? key : row == 'harnesses' ? harness(key) : undefined

/** The entities a tally's rankings name. */
export let entities = (rankings: Ranking[]): string[] =>
  rankings.flatMap((r) =>
    r.rows.map((x) => x.key).filter((k) => plain(r.row, k) == null)
  )

/** A number beside a row's dollars, as it reads. */
export let cell = (kind: Head[1], n: number): string =>
  kind == 'tokens' ? tokens(n) : String(n)
