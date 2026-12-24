// Ranked results, with a snippet.
//
// The extension (./compile.ts) decides membership — which entities a search
// selects. This module answers the other question a search box asks: of those,
// which come first, and what text matched? That is FTS5's `bm25` relevance and
// its `snippet()`, both of which can only be read in a statement that queries
// the index itself, so this module builds those statements and runs them.
//
// `hits()` runs them through a driver and returns {@link Hit}s; `find()` reads
// the indexes' sources off the file first. Ranking is by relevance alone;
// mixing in recency, popularity or anything else is an application's policy,
// applied to the results it gets back.

import type { Eid } from '@yaks/graph'
import {
  absentFrom,
  among,
  and,
  array,
  as,
  at,
  type BindOpts,
  catalogue,
  col,
  type Cte,
  desc,
  type Driver,
  eq,
  exists,
  type Expr,
  field,
  fn,
  from,
  type Join,
  lit,
  member,
  not,
  op,
  or,
  type Raw,
  type Select,
  select,
  type Selection,
  sourceScreen,
  sub,
  table,
  val,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import {
  columnsOf,
  type Field,
  type Index,
  indexes,
  ownOf,
  tableOf,
  trim,
  worded,
} from './fields.ts'
import {
  excerpt,
  keywords,
  match,
  named,
  split,
  term,
  wordings,
} from './term.ts'
import { cut, finder, holds } from './snippet.ts'
import { textsOf, windowsOf } from './texts.ts'

// One search hit: the entity, its rank, and a snippet marking the matches.
export type Hit = {
  // the matched entity
  entity: Eid
  // FTS5's bm25 for the matched wording, where a lower number is a closer match
  rank: number
  // matching text with distinctive terms wrapped in OPEN…CLOSE for display
  snippet: string
}

export type SearchOpts = {
  // how many hits at most (default 20)
  limit?: number
  // Index-order pages minimize billed rows; a single SQL sort minimizes CPU
  // when reopening a prefix match to refill tied ranks would cost more.
  plan?: 'index' | 'sort'
  // a statement selecting the ids of the entities a hit must be among — pass
  // @yaks/sql's `screen` of the rest of the query, and only rows the filters
  // already allow are ranked. One the compiler made carries its keyed `probe`
  screen?: Selection
  // the owner ids permitted to contribute matching text, per index
  screens?: Record<string, Raw>
  // how many words of context a snippet carries (default 10)
  context?: number
  // External-content sources, keyed by index. find() reads these from the schema.
  content?: Record<string, string>
  // the words as a name is written (./term.ts `named`): a hit whose stored
  // text is exactly this ranks before every other. `hits()` reads it off its
  // text; `ranked()` is handed it beside the match it ranks by
  name?: string
}

type RankOpts = SearchOpts & {
  // Candidate owner ids when the compiler could seek a subset of the filters.
  owners?: readonly number[]
  // The screen holds more than PROVE owners (`proven`), so every index is
  // opened without asking whether any of them carries its component.
  wide?: boolean
}

// The most owners a screen read whole (@yaks/sql `Selection.whole`) holds for
// a CPU sort to ask whether any of them carries an index's component before
// opening it (`proven`). Such a screen is read in full to be joined, whichever
// side drives: `(!entry&!knock&!notification|.created.by.person)` took 3.7 s
// to say none of the box's 1.9M transcript entries was among its owners,
// where opening the index and probing each match by key took 0.2 s. A screen
// past this is read no further, and the index is opened.
export let PROVE = 1024

// The most owners of one index's component a CPU sort lists out of a screen
// before ranking that index (`bearing`). Where a screen holds no more, the
// index is asked for those owners alone; ranked first, every row holding the
// words had its entity read to learn it was none of them: a word beside
// `(.doc.body~=graph|.doc.body~=yak)` sought the entity of each transcript
// entry saying it, 219 MB off the box's disk, though next to no entry is a doc
// (bug 5ac5ff71).
export let BEARING = 64

// A CPU sort's options once a screen read whole has been, once for every
// index and both of a ranking's passes: its owners in place of the screen when
// they are at most PROVE, else that it is `wide`. Asked by each index's
// statement, `(.content.body~=effort max|.doc.body~=effort max)` tested about
// a thousand texts over again for every word index: a query of that shape had
// read 1 GB in 11 s on the box and was still ranking (bug e0e58d70).
let proven = (db: Driver, opts: RankOpts): RankOpts => {
  let { screen, owners, wide, plan } = opts
  if (plan != 'sort' || owners || wide || !screen?.whole) return opts
  let ids = db.query(select({
    cols: [col('id')],
    from: from(screen, '__fts_screen'),
    limit: lit(PROVE + 1),
  })).map((r) => Number(r.id))
  return ids.length > PROVE
    ? { ...opts, wide: true }
    : { ...opts, owners: ids, screen: undefined }
}

// Each index has one text source and may be gated by another component.
// Restrict both before matching, so a public owner cannot reveal private text.
export let screens = (
  fields: Field[],
  vocab: Vocab,
  opts: BindOpts,
): Record<string, Raw> =>
  Object.fromEntries(
    indexes(worded(fields)).flatMap(({ name, comp, on }) => {
      let screen = sourceScreen(vocab, opts, [comp, ...on ? [on] : []])
      return screen ? [[name, screen]] : []
    }),
  )

export let permitted = (
  name: string,
  owner: ReturnType<typeof col>,
  screens?: Record<string, Raw>,
): Expr => {
  let screen = screens?.[name]
  return screen
    ? exists(select({
      cols: [lit(1)],
      from: from(screen, '__allowed'),
      where: eq(col('id', '__allowed'), owner),
    }))
    : lit(true)
}

// Component owner IDs are integer primary keys, so SQLite can test their
// indexes directly for IN without building a set or running a subquery per hit.
export let unworn = (comps: string[] = [], owner: Expr): Expr[] =>
  comps.map((comp) =>
    not(among(owner, select({ cols: [col('entity')], from: table(comp) })))
  )

// A prefix match can reopen and merge its postings for each keyed seek.
export let FEW = 4

// Seek into the postings' rowid range once, then test membership without
// asking FTS5 to reopen and merge a prefix's postings for each owner.
export let withinOwners = (owner: Expr, ids: readonly number[]): Expr =>
  ids.length <= FEW ? among(owner, ids.map((id) => lit(id))) : and(
    op('>=', owner, lit(Math.min(...ids))),
    op('<=', owner, lit(Math.max(...ids))),
    among(op('+', owner, lit(0)), array(ids)),
  )

// Whether one of `ids` carries the component an index reads its text from. An
// index holds rows only for owners that carry that component, so an index none
// of them carries holds no row of theirs, and a word beside them never reads
// it (bug af51b685).
export let carries = (db: Driver, ix: Index, ids: readonly number[]): boolean =>
  ids.length > 0 && db.query(select({
      cols: [lit(1)],
      from: table(ix.on ?? ix.comp),
      where: among(col('entity'), array(ids)),
      limit: lit(1),
    })).length > 0

// The ranked hits for a search, best first, or null when the text contains no
// word. The words are ANDed terms (./term.ts) and bm25 orders the results, so
// a search behaves as a set of words rather than as one phrase.
//
// The ranking is `best`; a snippet is cut last, and only for the rows
// returned, from their text read by key (./texts.ts, ./snippet.ts).
let alternatives = (forms: string[]): string =>
  forms.length == 1 ? forms[0] : forms.map((f) => `(${f})`).join(' OR ')

// Compare positions across wordings. Putting every term in one BM25 query
// rewards rows that repeat several spellings, which buries the original text
// under later discussions of how to find it.
let interleave = (rankings: Candidate[][], limit: number): Candidate[] => {
  let kept = new Map<number, Candidate>()
  let depth = Math.max(0, ...rankings.map((rows) => rows.length))
  for (let i = 0; i < depth; i++) {
    for (let rows of rankings) {
      let hit = rows[i]
      if (!hit || kept.has(hit.owner)) continue
      kept.set(hit.owner, hit)
      if (kept.size >= limit) return [...kept.values()]
    }
  }
  return [...kept.values()]
}

export let hits = (
  db: Driver,
  fields: Field[],
  text: string,
  opts: SearchOpts = {},
): Hit[] | null => {
  let forms = wordings(text)
  let rank = (words: string) =>
    best(db, fields, match(words), { name: named(words), ...opts })
  let literal = rank(text)
  if (!literal) return null
  let every = forms.length == 1 ? literal : interleave([
    literal,
    ...forms.slice(1).map((words) => rank(words) ?? []),
  ], opts.limit ?? 20)
  let ranking = [...every, ...most(db, fields, text, every, opts)]
  if (!ranking.length) return []
  let context = opts.context ?? 10
  // Rank uses the full match; the excerpt leaves common terms unmarked. Its
  // words are alternatives, so a row holding only some of them is marked too.
  let marked = alternatives(forms.map(excerpt))
  let find = finder(marked)
  // Where a text too long to match whole is excerpted: the longest phrase is
  // the likeliest to stand where the search meant.
  let needles = [...marked.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    .sort((a, b) => b.length - a.length)
  // Each eid is read by id, a seek a row: asked as a set, SQLite may walk
  // `entity` whole however few the ids, whatever its statistics say.
  let o = at('__owner'), e = at('entity')
  let eids = new Map(
    db.query(select({
      cols: [
        as(o('column1'), 'id'),
        as(
          sub(select({
            cols: [e('eid')],
            from: table('entity'),
            where: eq(e('id'), o('column1')),
          })),
          'eid',
        ),
      ],
      from: from(
        { t: 'values', rows: ranking.map((r) => [lit(r.owner)]) },
        '__owner',
      ),
    })).map((r) => [Number(r.id), String(r.eid)]),
  )
  let snippets = new Map<string, string>()
  indexes(worded(fields), db.stored?.v).forEach((ix, i) => {
    let mine = ranking.filter((r) => r.arm == i)
    if (!mine.length) return
    let content = opts.content?.[ix.name]
    for (
      let [owner, texts] of textsOf(db, ix, mine.map((r) => r.owner), content)
    ) {
      if (texts.some((t) => t.more)) {
        texts = windowsOf(db, ix, owner, needles, content)
      }
      snippets.set(`${i} ${owner}`, cut(texts, find, context))
    }
  })
  return ranking.flatMap((r) => {
    let entity = eids.get(r.owner)
    return entity == null ? [] : [{
      entity,
      rank: r.rank,
      snippet: snippets.get(`${r.arm} ${r.owner}`) ?? '',
    }]
  })
}

// How many of `most`'s candidates it re-sorts for each place it fills: the
// rows bm25 ranks best over the alternatives, among which those holding more
// of the words go first.
export let WIDE = 3

// The rows holding most of the words, best first, in the room the rows
// holding every word left: what a search of many words answers when no row
// holds them all. A question names its subject in a few of its words, and
// asking for every one found nothing for half of an agent's searches
// (T-6039: "my degree bachelor's major" against an entry saying "degree"
// and "graduated"). The distinctive words (./term.ts `keywords`) are
// alternatives; bm25 ranks the rows holding any, and of its best, those
// holding more of the words come first. bm25 sums what each word adds, so a
// short row saying one rare word often can outrank a row holding them all;
// the count puts coverage first. On the box's 1.9M transcript entries the
// alternatives' page ranked in 0.15 to 0.47 s, about what every word took.
let most = (
  db: Driver,
  fields: Field[],
  text: string,
  every: Candidate[],
  opts: SearchOpts,
): Candidate[] => {
  let limit = opts.limit ?? 20
  let room = limit - every.length
  if (room <= 0 || split(text).some((w) => w.startsWith('"'))) return []
  let terms = [...new Set(keywords(text).map(term).filter(Boolean))]
  if (!terms.length || terms.join(' OR ') == match(text)) return []
  let any = terms.filter((t) => rare(db, fields, t)).join(' OR ')
  if (!any) return []
  let seen = new Set(every.map((c) => c.owner))
  let pool = (best(db, fields, any, {
    ...opts,
    name: undefined,
    limit: every.length + room * WIDE,
  }) ?? []).filter((c) => !seen.has(c.owner))
  let held = holding(db, fields, terms, pool, opts.content)
  return pool
    .sort((a, b) =>
      (held.get(b.owner) ?? 0) - (held.get(a.owner) ?? 0) ||
      a.rank - b.rank || b.owner - a.owner
    )
    .slice(0, room)
}

// The most rows a word may hold and still be one of `most`'s alternatives.
// bm25 reads the length of every row it ranks (`<index>_docsize`), a seek a
// row, and the alternatives are ranked whole before a page is cut: a word most
// rows hold made them rank most of an index. On the box's 1.9M transcript
// entries an 88-character search of thirteen words, `error`, `tool`, `code`
// and `dec` among them, read 46.5 MB off the disk to rank its alternatives
// and ran past the read thread's 10 s (bug 3c17e98f). A word that common says
// little of what was asked: it still orders the rows the rarer words find
// (`holding`), but finds none itself.
export let RARE = 1000

// Whether at most RARE rows hold `t`, across the indexes: each read in index
// order, without ranking, and stopped one row past what is left, so a word
// every row holds costs RARE rows.
let rare = (db: Driver, fields: Field[], t: string): boolean => {
  let left = RARE + 1
  for (let ix of indexes(worded(fields), db.stored?.v)) {
    let fts = tableOf(ix)
    let [row] = db.query(select({
      cols: [as(fn('count', lit(1)), 'n')],
      from: from(
        select({
          cols: [col('rowid')],
          from: table(fts),
          where: op('match', col(fts), val(t)),
          limit: lit(left),
        }),
        '__held',
      ),
    }))
    left -= Number(row?.n ?? 0)
    if (left <= 0) return false
  }
  return true
}

// How many of `terms` each candidate holds in the index it ranked in, counted
// in its text. The index is asked, a read a term, only of the candidates whose
// text is too long to match whole: asked of them all, a 113-word message made
// 126 reads and 2.7 s of 107 texts holding 198 KB between them.
let holding = (
  db: Driver,
  fields: Field[],
  terms: string[],
  pool: Candidate[],
  content?: Record<string, string>,
): Map<number, number> => {
  let held = new Map<number, number>()
  if (terms.length < 2) return held
  let find = finder(terms.join(' OR '))
  indexes(worded(fields), db.stored?.v).forEach((ix, i) => {
    let ids = pool.filter((c) => c.arm == i).map((c) => c.owner)
    let texts = textsOf(db, ix, ids, content?.[ix.name])
    ids = ids.filter((id) => {
      let own = texts.get(id)
      if (!own || own.some((t) => t.more)) return true
      held.set(id, holds(own, find))
      return false
    })
    if (!ids.length) return
    let fts = tableOf(ix)
    let owner = col('rowid', fts)
    for (let t of terms) {
      let rows = db.query(select({
        cols: [as(owner, 'owner')],
        from: table(fts),
        where: and(
          op('match', col(fts), val(t)),
          withinOwners(owner, ids),
        ),
      }))
      for (let r of rows) {
        let o = Number(r.owner)
        held.set(o, (held.get(o) ?? 0) + 1)
      }
    }
  })
  return held
}

// The same ranking over a match expression already built from the words
// (term.ts), without snippets — what `.order=search` ranks by (./compile.ts):
// the entities' integer owners, best first.
export let ranked = (
  db: Driver,
  fields: Field[],
  t: string,
  opts: RankOpts = {},
): number[] => (best(db, fields, t, opts) ?? []).map((r) => r.owner)

// A ranked entity: its integer owner, its bm25 rank, the index it ranked best
// in (`arm`), and whether its stored text is the words exactly (`named`).
type Candidate = { owner: number; rank: number; arm: number; named: number }

// Read phrases before cutting the page. A short row repeating the words
// separately can outrank a long passage containing them together by bm25.
let best = (
  db: Driver,
  fields: Field[],
  t: string,
  asked: RankOpts,
): Candidate[] | null => {
  if (!t) return null
  let opts = proven(db, asked)
  let phrase = opts.name?.includes(' ') && term(opts.name)
  if (!phrase || t == phrase) return page(db, fields, t, opts)
  // A row holding the phrase holds every word, so the phrase is asked alone:
  // beside the words, bm25 merged each prefix again to rank the same rows, 1.2 s
  // for 13 of the box's transcript entries where the phrase takes 0.3 s.
  let first = page(db, fields, phrase, opts)
  let limit = opts.limit ?? 20
  if (!first || first.length >= limit) return first
  let rest = page(db, fields, t, { ...opts, name: undefined }) ?? []
  let seen = new Set(first.map((r) => r.owner))
  return [...first, ...rest.filter((r) => !seen.has(r.owner))].slice(0, limit)
}

// The best `limit` entities, one row each. An entity's best rank is its
// `min` across indexes, and its arm the index that rank came from.
//
// The ranking runs as a statement a step, and each statement admits through
// one index's screen. Workerd's SQLite refuses to name a common table
// expression once a statement holds 100 cursors (@yaks/sql `cursors`), and a
// visibility screen reads dozens, so four indexes' pages refused as one
// statement with their screens named, and written out without CTEs they pass
// the engine's 100 KB. So each index's page, its tied places and its
// exact names are read alone, and what joins them (the edge of a page, an
// entity's best index, the order) is plain arithmetic here.
//
// A page stops reading at its best rows. Each index answers only its own best
// `limit` admitted rows (`page`), through FTS5's own `order by rank`, which
// sorts inside the index and hands back just the rows taken: a yaks.app store
// bills each row a cursor hands back, so a broad word costs a page, not every
// match. The best `limit` entities across indexes are among each index's best
// `limit`, so nothing is lost by cutting each first. Admission (the screen,
// visibility, a tombstone) is tested as the index hands rows back, so a row
// the rest of the query refuses never takes a place.
//
// Equal matches go newest first, as a listing does, but FTS5 hands equal ranks
// back oldest first. So an index-order page reads one row past its last place,
// and when that row ranks the same as the last place, the places at that rank
// are taken again, newest first, by a `rowid desc` scan of the rows ranking
// exactly that (`newest`). A CPU sort orders ties itself.
//
// A name comes first. bm25 rewards a word said often in a short text, so a
// task saying "Mossvale" twice in its title outranks the project whose title
// is the one word, which sat past a hundred others for `mossvale`. So the
// matches whose stored text is exactly the words, ignoring case (`exactly`),
// rank before every other. They are found through the index as rows whose
// text begins with the words (FTS5's `^`), and only those rows are read to
// compare.
let page = (
  db: Driver,
  fields: Field[],
  t: string,
  opts: RankOpts,
): Candidate[] | null => {
  let arms = indexes(worded(fields), db.stored?.v)
  if (!t || !arms.length) return null
  let limit = opts.limit ?? 20
  let sorting = opts.plan == 'sort'
  // A compiler screen can join the postings by owner ID. Keep the FTS cursor
  // first so a sparse term never walks the visibility relation to find its
  // matches. A bare screen on the CPU sort is read once per statement.
  let keyed = opts.owners ? undefined : opts.screen?.keyed
  let probed = !!opts.screen?.probe
  let screen: Cte[] = opts.screen &&
      (sorting && !opts.owners || !keyed && !probed)
    ? [{
      name: '__fts_screen',
      // Selection already projects id. Keep the CTE eligible for unfolding.
      q: opts.screen,
      materialized: sorting && !probed,
    }]
    : []
  let ask = (
    q: Select,
    arm: number,
    named: 0 | 1,
    owners?: readonly number[],
  ): Candidate[] => {
    let joins: Join[] = keyed && !owners
      ? [{
        how: 'cross',
        src: from(keyed, '__fts_visible'),
        on: eq(
          col('id', '__fts_visible'),
          col('rowid', tableOf(arms[arm])),
        ),
      }]
      : []
    return db.query({ ...q, with: owners ? [] : screen, joins }).map((r) => ({
      owner: Number(r.owner),
      rank: Number(r.rank),
      arm,
      named,
    }))
  }
  let eligible = (owner: Expr) =>
    probed ? member(opts.screen!, owner) : exists(select({
      cols: [lit(1)],
      from: table('__fts_screen'),
      where: eq(col('id', '__fts_screen'), owner),
    }))
  // The only owners an index can answer, where they are known: the caller's,
  // or the few of a screen's that carry the index's component. None, and the
  // index is never opened (bug af51b685).
  // Joined, not crossed, with the index's component first: SQLite drives from
  // the smaller side, so a broad screen seeks a rare component's few owners,
  // and a rare component seeks a broad screen's, rather than walking either
  // in id order to find one. A screen's own CROSS JOIN pins every table
  // written after it, so the component written second could only be probed:
  // `.entry` walked 1.9M transcript entries to find one carrying a doc.
  let bearing = (arm: Index): readonly number[] | undefined => {
    if (opts.owners) return carries(db, arm, opts.owners) ? opts.owners : []
    if (!sorting || !opts.screen || opts.wide) return
    let ids = db.query(select({
      with: screen,
      cols: [as(col('id', '__fts_screen'), 'id')],
      from: table(arm.on ?? arm.comp, '__source'),
      joins: [{
        how: 'join',
        src: table('__fts_screen'),
        on: eq(col('entity', '__source'), col('id', '__fts_screen')),
      }],
      limit: lit(BEARING + 1),
    })).map((r) => Number(r.id))
    return ids.length <= BEARING ? ids : undefined
  }
  // An index's rows matching `expr`, among the live owners the caller admits.
  let admits = (owners?: readonly number[]): Admitted => (ix, expr) => {
    let fts = tableOf(ix)
    let owner = col('rowid', fts)
    return and(
      op('match', col(fts), val(expr)),
      ...owners ? [withinOwners(owner, owners)] : [],
      permitted(ix.name, owner, opts.screens),
      ...unworn(
        ['tombstone', ...ix.not ?? []],
        owner,
      ),
      ...opts.screen && !keyed && !owners ? [eligible(owner)] : [],
    )
  }
  let found = arms.flatMap((arm, i) => {
    let owners = bearing(arm)
    if (owners?.length == 0) return []
    let admitted = admits(owners)
    // Only a tombstone or a `found: false` mark can refuse a row here.
    let open = sorting && !owners && !opts.screen && !opts.screens?.[arm.name]
    let page = (open && foremost(db, arm, i, t, limit)) || ask(
      select({
        cols: [as(col('rowid'), 'owner'), as(col('rank'), 'rank')],
        from: table(tableOf(arm)),
        where: admitted(arm, t),
        order: [col('rank'), ...sorting ? [desc(col('rowid'))] : []],
        limit: lit(sorting ? limit : limit + 1),
      }),
      i,
      0,
      owners,
    )
    let worst = page.at(-1)?.rank
    let tied = page.filter((r) => r.rank == worst).length
    let placed = page.length > limit
      ? [
        ...page.filter((r) => r.rank != worst),
        ...tied > 1
          ? ask(newest(arm, t, worst!, tied - 1, admitted), i, 0, owners)
          : [],
      ]
      : page
    let names = (name: string): Candidate[] => {
      if (!sorting || arm.props.length == 1) {
        return ask(exactly(arm, t, name, lit(limit), admitted), i, 1, owners)
      }
      // Ranked in one read of the words: a read a name matched them again for
      // each, 282 ms for the 23 of the box's docs titled `session`.
      let ids = ask(called(arm, name, admitted), i, 1, owners)
        .map((r) => r.owner)
      return ids.length
        ? ask(
          select({
            cols: [as(col('rowid'), 'owner'), as(col('rank'), 'rank')],
            from: table(tableOf(arm)),
            where: admits(ids)(arm, t),
            order: [col('rank'), desc(col('rowid'))],
            limit: lit(limit),
          }),
          i,
          1,
          ids,
        )
        : []
    }
    return [
      ...placed,
      ...opts.name && ownOf(arm).length ? names(opts.name) : [],
    ]
  })
  let by = new Map<number, Candidate>()
  for (let c of found) {
    let held = by.get(c.owner)
    if (!held) by.set(c.owner, { ...c })
    else {
      if (c.rank < held.rank) Object.assign(held, { rank: c.rank, arm: c.arm })
      held.named = Math.max(held.named, c.named)
    }
  }
  return [...by.values()]
    .sort((a, b) => b.named - a.named || a.rank - b.rank || b.owner - a.owner)
    .slice(0, limit)
}

type Admitted = (ix: Index, expr: string) => Expr

// How many of an index's best rows `foremost` reads for each place on a page.
let SPARE = 2

// An index's best `limit` live rows on a CPU sort, admitted after they are
// ranked rather than before: nearly every match is live, and seeking each in
// the box's 4M tombstones and its quarantine took longer than ranking them
// (`session`, 210,000 transcript entries: 674 ms against 292). Null when the
// rows refused leave the page short of matches that may stand past those read,
// so the caller admits every match instead.
let foremost = (
  db: Driver,
  ix: Index,
  arm: number,
  t: string,
  limit: number,
): Candidate[] | null => {
  let fts = tableOf(ix), read = limit * SPARE, best = at('__best')
  let rows = db.query(select({
    // Materialized, so admission is never folded in ahead of the sort.
    with: [{
      name: '__best',
      q: select({
        cols: [as(col('rowid'), 'owner'), as(col('rank'), 'rank')],
        from: table(fts),
        where: op('match', col(fts), val(t)),
        order: [col('rank'), desc(col('rowid'))],
        limit: lit(read),
      }),
      materialized: true,
    }],
    cols: [
      as(best('owner'), 'owner'),
      as(best('rank'), 'rank'),
      as(and(...unworn(['tombstone', ...ix.not ?? []], best('owner'))), 'live'),
    ],
    from: table('__best'),
    order: [best('rank'), desc(best('owner'))],
  }))
  let live = rows.filter((r) => Number(r.live))
  return live.length < limit && rows.length == read
    ? null
    : live.slice(0, limit).map((r) => ({
      owner: Number(r.owner),
      rank: Number(r.rank),
      arm,
      named: 0,
    }))
}

// An index's places at its worst rank `worst` when the row past its last place
// ties with them, taken again newest first: `room` of them, all who share that
// rank but the row past. It matches the rank through `bm25`, since FTS5 reads
// a constraint on `rank` as its configuration.
let newest = (
  ix: Index,
  t: string,
  worst: number,
  room: number,
  admitted: Admitted,
): Select => {
  let fts = tableOf(ix)
  return select({
    cols: [as(col('rowid'), 'owner'), as(col('rank'), 'rank')],
    from: table(fts),
    where: and(eq(fn('bm25', col(fts)), val(worst)), admitted(ix, t)),
    order: [desc(col('rowid'))],
    limit: lit(room),
  })
}

// An index's best `limit` admitted owners whose stored text, in any of its
// columns, is exactly `name`: the rows whose text begins with it (`^`), each
// read once to compare, and each ranked by the words `t` as a hit is. In an
// index of one column every such row says the same words in the same length,
// so all rank alike and the best are the newest: the scan stops at `limit`.
// In an index of several, the rest of a row moves its rank, so every name is
// ranked. Only the columns holding their own text are asked (`ownOf`): the
// value of one kept elsewhere is its address, which no name is, and comparing
// each of the box's transcript entries that begin with `the` took 8 s.
let exactly = (
  ix: Index,
  t: string,
  name: string,
  limit: Expr,
  admitted: Admitted,
): Select => {
  let fts = tableOf(ix)
  let rank = sub(select({
    cols: [col('rank', '__rank')],
    from: table(fts, '__rank'),
    where: and(
      op('match', col(fts, '__rank'), val(t)),
      eq(col('rowid', '__rank'), col('rowid', fts)),
    ),
  }))
  return {
    ...called(ix, name, admitted),
    cols: [as(col('rowid'), 'owner'), as(rank, 'rank')],
    order: [...ix.props.length > 1 ? [col('rank')] : [], desc(col('rowid'))],
    limit,
  }
}

// The admitted owners `exactly` ranks, in no order.
let called = (ix: Index, name: string, admitted: Admitted): Select => {
  let { comp } = ix, own = ownOf(ix), fts = tableOf(ix)
  let columns = own.map((p) => columnsOf(ix)[ix.props.indexOf(p)])
  let n = at('__named')
  let same = (p: string) =>
    eq(fn('lower', fn('trim', n(field(p)))), fn('lower', val(name)))
  return select({
    cols: [as(col('rowid'), 'owner')],
    from: table(fts),
    where: and(
      admitted(
        ix,
        `{${columns.map((c) => `"${c}"`).join(' ')}} : ^"${
          name.replaceAll('"', '')
        }"`,
      ),
      exists(select({
        cols: [lit(1)],
        from: table(comp, '__named'),
        where: and(
          eq(n('entity'), col('rowid', fts)),
          or(...own.map(same)),
        ),
      })),
    ),
  })
}

/** What {@link find} is asked beside its words: {@link SearchOpts} less the
 * screens and sources it reads off the file itself. */
export type FindOpts = Omit<SearchOpts, 'screens' | 'content'> & {
  // The reader's scope (@yaks/graph `scope`). The vocabulary supplies the
  // layout for its screen when the connection has no fitted vocabulary.
  scope?: BindOpts
  vocab?: Vocab
}

// The hits for a search, closest first. Returns [] for text containing no word
// and for a vocabulary with nothing indexed — a search that cannot be run finds
// nothing, rather than everything.
export let find = (
  db: Driver,
  fields: Field[],
  text: string,
  { scope, vocab, ...opts }: FindOpts = {},
): Hit[] => {
  let v = db.stored?.v
  let layout = v ?? vocab
  if (scope && !layout) throw new Error('a scoped search requires a vocabulary')
  let tables = catalogue(db).filter((o) => o.type == 'table')
  let namesOf = new Map(
    indexes(worded(fields), v).map((ix) => [tableOf(ix), ix.name]),
  )
  let content = Object.fromEntries(tables.flatMap((o) => {
    let source = /content='([^']*)'/.exec(o.sql ?? '')?.[1]
    let name = namesOf.get(o.name)
    return source && name != null ? [[name, source]] : []
  }))
  // An index stands once its component's first write made it, and a scope
  // reads a component no table stands for as worn by nobody (@yaks/sqlite).
  let names = new Set(tables.map((o) => o.name))
  let live = fields.filter((f) => (f.on ?? f.comp) in content)
    .map((f) => trim(f, (comp) => names.has(comp)))
  return hits(db, live, text, {
    plan: db.file ? 'sort' : 'index',
    content,
    ...scope && layout && {
      screens: screens(live, layout, {
        ...scope,
        absent: absentFrom(layout, names),
      }),
    },
    ...opts,
  }) ?? []
}
