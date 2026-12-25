// The query half: a bare word in a query compiles to an FTS5 match.
//
// A query mixes words and filters — `hobbit .book.price<20` — and @yaks/query parses
// each bare word as a `text` clause. @yaks/sql compiles every clause except
// that one; this module is the @yaks/sql extension that compiles it, registered
// through `compile(ast, vocab, { extend: [search(fields)] })`.
//
// One clause is one word, or one run somebody quoted (@yaks/query splits on
// whitespace), so `term` converts it — a word matches as a prefix, a quoted run
// stays a phrase — and several words are ANDed together the way every other
// clause is.
//
// The generated condition is one `in` subquery per indexed component, ORed
// together: an index's rowid is the entity's integer id in the `entity` table,
// so a match yields ids the surrounding statement already uses, and no join is
// needed. The AND between words comes from how @yaks/sql combines clauses, not
// from this file.
//
// `.order=search` ranks what the words selected by relevance, closest first
// (`.order=-search` the weakest first). bm25 can only be read in a statement
// that matches the index, and an ORDER BY term re-matching per row costs a
// whole search per row, so the ranking runs once, through the server's own
// connection, among the rows the rest of the query admits (./search.ts). The
// order is then each entity's place in it, spelled over integer ids: the one
// value an ORDER BY here can carry. A window of a query with words that states
// no order is ranked the same way (`ranks`): a page of a search is its best
// rows, as a search box's are, never its newest. Its first page ranks only as
// many as it shows and reads only those (`reach`), so a broad word costs a
// page, not every match. A search composed without a connection selects but
// does not rank.

import {
  among,
  and,
  as,
  col,
  type Compound,
  count,
  desc,
  type Driver,
  eq,
  type Expr,
  type Extension,
  FALSE,
  fn,
  from,
  type Join,
  lit,
  lookup,
  member,
  not,
  op,
  or,
  partsAsked,
  type Query,
  type Raw,
  type Screen,
  type Select,
  select,
  type Selection,
  type Site,
  type Source,
  table,
  TRUE,
  unionAll,
  Unsupported,
  val,
} from '@yaks/sql'
import {
  carries,
  FEW,
  permitted,
  ranked,
  screens,
  unworn,
  withinOwners,
} from './search.ts'
import { type Field, indexes, tableOf, tailOf, trim, worded } from './fields.ts'
import { grammed, keywords, named, phrased, term } from './term.ts'
import { DONE, type Filler, PAST, PIECES, SPAN } from './ddl.ts'
import { type And, map, words as wordsIn } from '@yaks/query/core'
import type { Prop, Vocab } from '@yaks/vocab'

// The ranking `.order=` names.
export let SEARCH = 'search'

// How many of the best matches `.order=search` puts in order; any past them
// follow, newest first.
export let RANKED = 1000

// How many of a query's best rows its answer reaches, when those are all it
// reaches: the first page (no `.after`) of a window of at most `RANKED` rows
// ordered by search, whose words are all clauses of its own, under AND or OR.
// The ranking finds rows holding every word among those the query admits with
// its words taken as true, so each answers the query whichever arm its words
// stand in, and each comes before a row holding only some of them. A word in a
// child filter is another row's, which this ranking never sees.
///
/// let { parse } = await import('@yaks/query')
/// reach(parse('dragon .limit=5 .order=search')) -> 5
/// reach(parse('dragon .limit=5 .order=-search')) -> null
/// reach(parse('dragon .limit=5 .order=search .after=7')) -> null
/// reach(parse('(dragon|scale) .limit=5 .order=search')) -> 5
/// reach(parse('dragon (scale) .limit=5 .order=search')) -> 5
/// reach(parse('dragon .limit=5000 .order=search')) -> null
export let reach = (q: And): number | null => {
  let limit = q.clauses.find((c) => c.kind == 'limit')
  let orders = q.clauses.filter((c) => c.kind == 'order')
  if (
    !limit || limit.n < 1 || limit.n > RANKED ||
    orders.length != 1 || orders[0].value != SEARCH ||
    q.clauses.some((c) => c.kind == 'after')
  ) return null
  let all = 0
  map(q, (c) => {
    if (c.kind == 'text') all++
    return c
  })
  return all == wordsIn(q).length ? limit.n : null
}

// How many rows a substring index may find for a `~=` needle for a read to
// be driven from them, each read and tested. Past it the needle is common, and
// a read in its own order stops at its page sooner. On the box's 700,000
// transcript texts the two cost the same near 4,000: a page of 25 of a needle
// that many hold is found within about 4,400 texts in order.
export let FEW_TEXTS = 4000

// Try the indexed screen first for a filtered ranking. Keep only a bounded
// set in the compiler, falling back to keyed probes for a wide screen.
let SCREEN = 4096

let candidates = (db: Driver, screen: Selection): number[] | undefined => {
  let seek = screen.seek?.()
  if (!seek) return
  let ids = db.query(select({
    cols: [col('id')],
    from: from(seek),
    limit: lit(SCREEN + 1),
  })).map((r) => Number(r.id))
  return ids.length <= SCREEN ? ids : undefined
}

// The @yaks/sql extension that resolves bare words against the search indexes.
// It handles the `text` clause, covering every indexed field, and orders by
// relevance to those words. Without this extension @yaks/sql rejects bare
// words rather than assuming an index exists. It also answers which owners a
// `~=` test of a substring-indexed property can hold (`contains`), sized
// through `db`; `fill` says which index is still being filled, and holds only
// the rows its cursor has passed until it is, so it answers nothing. `few` is
// how many rows an index may find and still drive the read (FEW_TEXTS).
export let search = (
  fields: Field[],
  db?: Driver,
  fill?: Pick<Filler, 'pending'>,
  few: number = FEW_TEXTS,
): Extension => {
  // Whether the file holds a substring index, asked once a read.
  let standing = new Map<string, boolean>()
  let stands = (fts: string): boolean => {
    let is = standing.get(fts)
    if (is == null) {
      standing.set(
        fts,
        is = !!db!.query(select({
          cols: [lit(1)],
          from: table('sqlite_schema'),
          where: eq(col('name'), val(fts)),
        })).length,
      )
    }
    return is
  }
  // What each needle's index found this query, by index and needle: one
  // read asks again for each plan it weighs.
  let found = new Map<string, { owners: Query; few: boolean }>()
  // The words this query searched for (as terms, and as typed), and what the
  // rest of it selects, remembered for its `.order=search`.
  let words: string[] = []
  let said: string[] = []
  // The query being compiled: whether it asks for a whole by its parts.
  let query: And | null = null
  let asked: Screen | null = null
  // The owners in relevance order, resolved once a query.
  let held: number[] | null = null
  let narrow: { screen?: Selection; owners?: number[] } | undefined
  let sources: ReturnType<typeof screens> = {}
  let membership = new Map<Screen, Raw | null>()
  let shared = new Map<Screen, Source>()
  // How many of the best rows this query's answer reaches, when that is all
  // it reaches (`reach`), and whether the ranking is being read.
  let page: number | null = null
  let ranking = false
  let aspects: ReturnType<typeof screens> = {}
  // The fields whose index stands: one over a component no table stands for
  // yet (@yaks/sql `Site.absent`) holds nothing, and has no index to ask, and
  // nobody wears such a component to be left out by it.
  let live = fields
  let seen = (site: Site) => {
    let gone = new Set(site.absent)
    live = gone.size
      ? fields.filter((f) => !gone.has(f.comp) && !(f.on && gone.has(f.on)))
        .map((f) => trim(f, (comp) => !gone.has(comp)))
      : fields
    aspects = screens(live, site.vocab, {
      visibility: { components: site.visibility?.components },
      absent: site.absent,
    })
  }
  // The owners the rest of the query admits, read once a query when its screen
  // can seek them (`candidates`). A word of the query is searched among those
  // owners, ranked or not. Before, only a ranked page narrowed a word, so an
  // unranked word beside a disjunction searched every row it matched (bug
  // af51b685). Without a connection nothing is sought.
  let narrowed = (): { screen?: Selection; owners?: number[] } => {
    if (!db) return {}
    if (!narrow) {
      let screen = asked?.() ?? undefined
      narrow = {
        screen,
        owners: screen && db.file ? candidates(db, screen) : undefined,
      }
    }
    return narrow
  }
  let told = (site: Site): Prop[] =>
    query ? partsAsked(site.vocab, query, site.absent) : []
  // The indexes a part's own text is in, each joined to the part that holds it,
  // where the part and the text match and neither it nor its whole is hidden.
  let partial = (
    of: Prop[],
    vocab: Vocab,
    match: string,
    within: (whole: Expr) => Expr = () => TRUE,
  ) =>
    of.flatMap(({ comp, prop }) =>
      indexes(worded(live), db?.stored?.v ?? vocab)
        .filter((ix) => ix.name == comp)
        .map((ix) => {
          let fts = tableOf(ix), row = col('rowid', fts)
          let whole = col(prop, '__part')
          return {
            cols: [as(whole, 'owner')],
            from: table(fts),
            joins: [{
              how: 'cross',
              src: table(comp, '__part'),
              on: eq(col('entity', '__part'), row),
            }] as Join[],
            where: and(
              op('match', col(fts), val(match)),
              permitted(ix.name, row, sources),
              ...unworn(['tombstone', ...ix.not ?? []], row),
              ...unworn(ix.not, whole),
              within(whole),
            ),
            whole,
            rank: col('rank', fts),
          }
        })
    )
  // The wholes a part of which holds any of the words, best part first. The
  // rest of the query is asked once a whole, not once a matching part.
  let byParts = (of: Prop[], vocab: Vocab, screen?: Selection): number[] =>
    partial(of, vocab, words.map((w) => `(${w})`).join(' OR '))
      .flatMap(({ whole, rank, ...q }) => {
        let best = select({
          ...q,
          cols: [...q.cols, as(fn('min', rank), 'best')],
          group: [whole],
        })
        let owner = col('owner', '__best')
        return db!.query(select({
          cols: [as(owner, 'owner')],
          from: from(best, '__best'),
          where: screen ? member(screen, owner) : TRUE,
          order: [col('best', '__best'), desc(owner)],
          limit: lit(RANKED),
        })).map((r) => Number(r.owner))
      })
  // The fields a row asked for can be found by itself: a part is never its own
  // whole, so a query asking for the whole reads no part's index for it.
  let apart = (of: Prop[]) =>
    of.length
      ? live.filter((f) => !of.some((p) => p.comp == (f.on ?? f.comp)))
      : live
  // A word nearly every text says (`what`, `the`) tells no whole from
  // another: a whole of many parts holds them all, and finding that out reads
  // most of an index. Beside a distinctive word it neither filters nor ranks.
  let filler = (word: string) =>
    !keywords(word).length &&
    wordsIn(query!).some((w) => keywords(w).length)
  let rank = (of: Prop[], vocab: Vocab): number[] => {
    if (held) return held
    let { screen, owners } = narrowed()
    ranking = true
    try {
      if (of.length) {
        let kept = said.filter((w) => !filler(w))
        said = kept
        words = [...new Set(kept.map((w) => term(w)!))]
      }
      let own = ranked(db!, apart(of), words.join(' '), {
        screen,
        owners,
        // The query's screen already admits the owner through entity visibility.
        // Repeating it for each text source multiplies the ranking's VM program.
        screens: screen ? aspects : sources,
        limit: page ?? RANKED,
        plan: db!.file ? 'sort' : 'index',
        name: named(said.join(' ')),
      })
      // A whole found by its own text, then by the best of its parts.
      held = of.length
        ? [...new Set([...own, ...byParts(of, vocab, screen)])]
        : own
    } finally {
      ranking = false
    }
    return held
  }
  return {
    name: 'fts',
    // A ranked page's words select its best rows, `page` owners at most.
    few: (q) => db && reach(q) != null ? ['text'] : [],
    begin: (screen, q) => {
      found.clear()
      standing.clear()
      asked = screen
      held = null
      narrow = undefined
      sources = {}
      membership.clear()
      shared.clear()
      page = db ? reach(q) : null
      // A page's words are all the query's own, so they are known now.
      words = []
      said = []
      query = q
      for (let w of page == null ? [] : wordsIn(q)) {
        let t = term(w)
        if (t && !words.includes(t)) {
          words.push(t)
          said.push(w)
        }
      }
    },
    compile: {
      text: (clause, site) => {
        if (clause.kind != 'text') return null
        let t = term(clause.value)
        seen(site)
        // A search containing no word matches nothing. Compiling it to a
        // constant false keeps the query away from the index rather than
        // widening the result set. Nor does one with no index to search.
        if (!t || !live.length) return FALSE
        // A first page of a search is its best rows and no others, so when the
        // ranking fills it, its words select just those, ranked once among
        // what the rest of the query admits, rather than every match. A page
        // the ranking leaves short reads every match: words found in different
        // indexes match where no one index ranks them, and follow the ranked.
        let of = told(site)
        if (of.length && filler(clause.value)) return TRUE
        // One word's ranked wholes all hold it, parts or not; several words
        // rank a whole whose parts hold any of them.
        if (
          page != null && !ranking && (!of.length || wordsIn(query!).length < 2)
        ) {
          sources = screens(live, site.vocab, {
            visibility: site.visibility,
            absent: site.absent,
          })
          let ids = rank(of, site.vocab)
          // One word's ranked wholes are every whole that holds it, so their
          // first page is the answer without reading its parts again.
          if (of.length || ids.length == page) {
            return ids.length
              ? among(site.owner, ids.slice(0, page).map((id) => lit(id)))
              : FALSE
          }
        }
        // A screen compiled for another extension reads this clause again.
        if (!words.includes(t)) {
          words.push(t)
          said.push(clause.value)
        }
        sources = screens(live, site.vocab, {
          visibility: site.visibility,
          absent: site.absent,
        })
        let screen = site.screen
        let allowed: Source | undefined
        // A word of this query itself, in its own owner scope (`site.screen`).
        let scope = !ranking && site.screen ? narrowed().owners : undefined
        if (!scope && screen?.maximum != null && screen.maximum <= FEW) {
          if (!membership.has(screen)) membership.set(screen, screen())
          let within = membership.get(screen)
          if (within) {
            allowed = shared.get(screen)
            if (!allowed) shared.set(screen, allowed = site.share(within))
          }
        }
        // The owner is a row the query already admits through entity
        // visibility, so a posting is asked only what its component's own
        // visibility says. Asking each posting the entity's too sought the
        // entity table once for every row holding the word: `task` beside a
        // project's tasks read millions of transcript rows' entities cold.
        // An index none of the scope's owners carries holds no row of theirs.
        let arms = indexes(worded(apart(of)), db?.stored?.v ?? site.vocab)
          .filter(
            (ix) => !scope || carries(db!, ix, scope),
          )
        let inParts = partial(
          of,
          site.vocab,
          t,
          (whole) => scope ? withinOwners(whole, scope) : TRUE,
        ).map(({ whole: _whole, rank: _rank, ...q }) =>
          among(site.owner, select(q))
        )
        return arms.length || inParts.length
          ? or(
            ...inParts,
            ...arms.map((ix) => {
              let { name, not } = ix, fts = tableOf(ix)
              return among(
                site.owner,
                select({
                  cols: [col('rowid')],
                  from: table(fts),
                  where: and(
                    op('match', col(fts), val(t)),
                    permitted(name, col('rowid', fts), aspects),
                    ...unworn(not, col('rowid', fts)),
                    ...scope ? [withinOwners(col('rowid', fts), scope)] : [],
                    ...allowed
                      ? [among(
                        col('rowid', fts),
                        select({ cols: [col('id')], from: allowed }),
                      )]
                      : [],
                  ),
                }),
              )
            }),
          )
          : FALSE
      },
    },
    // The texts a property's substring index finds holding all of a needle's
    // trigrams, in their first CUT or a piece of their tail past it, and the
    // ones longer than CUT whose pieces are still owed (`PAST` without
    // `DONE`), and whether there are at most FEW_TEXTS of them. A needle's
    // first SPAN characters lie whole in the first CUT or in one piece, so
    // its trigrams are those characters'. Until the tail index stands,
    // the marker alone identifies every longer text.
    //
    // More than FEW_TEXTS of them, the texts a word index finds holding the
    // needle's whole words in order (`phrased`) take their place where those
    // are few: one that covers the property for every owner the read keeps,
    // its text's own or one of a component the read requires (`within`). A
    // phrase of common words is in every long text's trigrams, and few of
    // their words: `.entry & .content.body~="apps shows the new button"`
    // found 18,841 texts holding 1.1 GB, and walked the box's every entity
    // to test them, 11 s (bug 14fa2b99); "shows the new" is in 117, and
    // "shows the new button" * fewer still.
    contains: (comp, prop, needle, within = []) => {
      // SQLite's trigram tokenizer and Unicode lowercasing can disagree.
      // Only use its candidates for the ASCII LIKE path.
      if (/\P{ASCII}/u.test(needle)) return null
      let ix = indexes(fields, db?.stored?.v).find((ix) =>
        ix.trigram && ix.comp == comp && ix.props.includes(prop)
      )
      let m = ix && grammed([...needle].slice(0, SPAN).join(''))
      if (!ix || !m) return null
      let fts = tableOf(ix), tail = tailOf(ix)
      let match = (t: string, q: string) => op('match', col(t), val(q))
      let owners: Query = db && stands(tail)
        ? unionAll(
          select({
            cols: [col('rowid')],
            from: table(fts),
            where: match(fts, m),
          }),
          select({
            cols: [op('/', col('rowid'), lit(PIECES))],
            from: table(tail),
            where: match(tail, m),
          }),
          select({
            cols: [col('rowid')],
            from: table(fts),
            where: and(
              match(fts, `"${PAST}"`),
              not(among(
                op('*', col('rowid'), lit(PIECES)),
                select({
                  cols: [col('rowid')],
                  from: table(tail),
                  where: match(tail, `"${DONE}"`),
                }),
              )),
            ),
          }),
        )
        : select({
          cols: [col('rowid')],
          from: table(fts),
          where: match(fts, `(${m}) OR "${PAST}"`),
        })
      // An index this file does not hold yet (its writer has not opened it
      // with this vocabulary), or holds while still filling it, finds too
      // few: the read goes in its own order and tests every text, and,
      // answered rather than declined, is built again next time rather than
      // kept (@yaks/sql kept.ts).
      if (!db || !stands(fts) || fill?.pending(fts)) return { few: false }
      let phrase = phrased(needle)
      let words = phrase
        ? indexes(worded(fields), db.stored?.v).find((w) =>
          w.comp == comp && w.props.includes(prop) &&
          (!w.on || within.includes(w.on)) && stands(tableOf(w)) &&
          !fill?.pending(tableOf(w))
        )
        : undefined
      let key = `${fts}\0${m}\0${words ? tableOf(words) : ''}`
      let known = found.get(key)
      if (known) return known
      // Only a caller's read begins, so a compile that never does (a rule's
      // patterns) keeps no more than a few.
      if (found.size >= 64) found.clear()
      let rare = (q: Select | Compound) =>
        Number(
          db.query(select({
            cols: [as(count(), 'n')],
            from: from({ ...q, limit: lit(few + 1) }, 'r'),
          }))[0].n,
        ) <= few
      let said = words && select({
        cols: [col('rowid')],
        from: table(tableOf(words)),
        where: match(tableOf(words), phrase!),
      })
      let answer = rare(owners)
        ? { owners, few: true }
        : said && rare(said)
        ? { owners: said, few: true }
        : { owners, few: false }
      found.set(key, answer)
      return answer
    },

    // A window of a query with words in it is a search's best rows unless it
    // says otherwise, where there is a connection to rank through.
    ranks: (q) => db && wordsIn(q).some((w) => !!term(w)) ? SEARCH : null,
    order: (value, site) => {
      if (value != SEARCH) return null
      seen(site)
      if (!words.length || !db) {
        throw new Unsupported(
          `.order=${SEARCH}`,
          db
            ? 'nothing to rank by — it orders the words of a text search'
            : 'a search composed without a connection does not rank',
          '@yaks/fts',
        )
      }
      let ids = rank(told(site), site.vocab)
      // No match selects no rows, so there is nothing to put in order.
      if (!ids.length) return lit(null)
      // Site.owner is this row's stable integer id, including cursor anchors.
      return lookup(
        site.owner,
        ids.map((id, i) => [id, lit(i)]),
        { stable: true },
        lit(ids.length),
      )
    },
  }
}
