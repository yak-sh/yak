// Query projection, name resolution and caller views over committed storage.
// A read-only graph and the writable graph use the same read pipeline.
import {
  type After,
  and,
  type Clause,
  eq,
  list,
  map,
  mask,
  parse,
  present,
  want,
  words,
} from '@yaks/query/core'
import { matcher, rows as matchRows } from '@yaks/match'
import type { Vocab } from '@yaks/vocab'
import { BARE, hexOf, SHORT, unnamed } from '@yaks/id'
import { starting } from '@yaks/id/graph'
import { type Context, context, during, live, peek, scope } from '@yaks/trace'
import { after, each, isPromise } from '@yaks/fp'
import type { Bundle, Eid } from './bundle.ts'
import type {
  Query,
  ReadOpts,
  ReadTx,
  Row,
  Storage,
  Taken,
  Visibility,
} from './storage.ts'
import { detached } from './storage.ts'
import type { Plugin, ReadContext, ReadView } from './plugin.ts'
import type { Graph, GraphBranches, Options } from './graph.ts'
import { Refused } from './errors.ts'
import { minted } from './mint.ts'
import { addressing, withPerson } from './said.ts'
import { aggregate } from './aggregate.ts'
import { flat, named, only, projection } from './projection.ts'
import { labelQueries, labelQueryColumn } from './query-values.ts'
import { namespaceViews, readPluginIn } from './namespace.ts'

/** The committed storage a reader needs, without any mutation methods. */
export type ReadStorage = Pick<Storage, 'read' | 'rows' | 'get' | 'revision'>
export type Reader =
  & Pick<
    Graph,
    | 'read'
    | 'rows'
    | 'get'
    | 'address'
    | 'named'
    | 'prose'
    | 'ask'
    | 'answer'
    | 'view'
    | 'rewrites'
    | 'scope'
  >
  & {
    use: (plugin: Plugin) => void
  }

/** Retain the caller's activity context across asynchronous read hooks. A
 * value already here runs on in the caller's own context, so a synchronous
 * read enters no scope. */
export let continuing = <A, B>(
  value: A | Promise<A>,
  run: (value: A) => B,
): B | Promise<Awaited<B>> => {
  if (!isPromise(value)) return run(value)
  let at = context()
  return after(value, at ? (value) => scope(at, () => run(value)) : run)
}

/** What an id several entities fit is refused with: a few of their eids, so
 * the caller can give enough of one to tell it apart. */
export let fits = (id: string, eids: Eid[]): string =>
  `${id} names ${eids.length} entities (${eids.slice(0, 3).join(', ')}` +
  `${eids.length > 3 ? ', …' : ''}); give more of it`

/** Whether an id is written as a short handle, with or without its `#`. */
export let handled = (id: string): boolean =>
  SHORT.test(id) || BARE.test(id) && !minted(id)

let titled = (
  tx: ReadTx,
  vocab: Vocab,
  id: string,
): boolean | Promise<boolean> =>
  !!vocab.prop('doc', 'title') &&
  after(
    tx.read(and(eq('doc.title', id), want('entity'))),
    (rows) => rows.length > 0,
  )

/** Resolve a copied handle after names and numbers. A matching eid or title
 * keeps its spelling, and all other matches are left for the caller to decide
 * whether to refuse an ambiguity. */
export let bareHandles = (
  tx: ReadTx,
  vocab: Vocab,
  ids: string[],
): Map<string, Eid | Eid[]> | Promise<Map<string, Eid | Eid[]>> =>
  each(
    [...new Set(ids.filter(handled))],
    new Map<string, Eid | Eid[]>(),
    (at, id) => {
      let explicit = id.startsWith('#')
      let hex = explicit ? hexOf(id) : id.toLowerCase()
      return after(starting(tx, hex), (eids) =>
        !eids.length || eids.includes(id) ? at : after(
          !explicit && titled(tx, vocab, id),
          (held) =>
            held ? at : at.set(id, eids.length == 1 ? eids[0] : eids),
        ))
    },
  )

/** How strictly an address holds an id to naming one entity: `one` refuses
 * an id naming nothing or several; `query` keeps one naming nothing as
 * written and refuses several; `cursor` adds cursor syntax to an ambiguity;
 * `words` leaves out both. */
type Strict = 'one' | 'query' | 'words' | 'cursor'

let cursorRefusal = (message: string): Refused =>
  new Refused(
    `${message}. Use .after=<full eid>, an entity number, a human id, or a unique eid prefix.`,
  )

/** How many addressed ids a reader keeps for one revision of its store. */
let ANSWERED = 2_048

/** Read through the graph's projection and addressing rules. An owning host
 * can supply its traced committed transaction; otherwise only reads are
 * exposed to plugins. Admission, rules, writes and effects never run here. */
export let reader = (opts: {
  storage: ReadStorage
  vocab: Vocab
  plugins?: Plugin[]
  outside?: () => ReadTx
}): Reader => {
  let { storage, vocab } = opts
  let plugins = (opts.plugins ?? []).map((p) => readPluginIn(p, vocab))
  let askHooks = plugins.filter((p) => p.ask)
  let answerHooks = plugins.filter((p) => p.answer)
  let viewHooks = plugins.filter((p) => p.view)
  const emptyReadOpts: ReadOpts = {}
  let outsideRead = opts.outside ?? (() => ({
    read: (q, o, comps) => storage.read(q, o, comps),
    get: (ids, comps, o) => storage.get(ids, comps, o),
  }))
  let scoped = (readOpts: ReadOpts = {}): ReadOpts => {
    let visibility = readOpts.visibility
    let combine = (
      a: Query | undefined,
      b: Query | undefined,
    ): Query | undefined =>
      !a ? b : !b ? a : and(
        typeof a == 'string' ? parse(a) : a,
        typeof b == 'string' ? parse(b) : b,
      )
    for (let p of plugins) {
      let more = p.scope?.({ opts: readOpts, tx: outsideRead(), vocab })
      if (!more) continue
      let components: NonNullable<Visibility['components']> = {
        ...visibility?.components,
      }
      for (let [name, q] of Object.entries(more.components ?? {})) {
        components[name] = combine(components[name], q)!
      }
      visibility = {
        entity: combine(visibility?.entity, more.entity),
        components,
        ...(more.dependencies || visibility?.dependencies
          ? {
            dependencies: [
              ...visibility?.dependencies ?? [],
              ...more.dependencies ?? [],
            ],
          }
          : {}),
      }
    }
    return visibility ? { ...readOpts, visibility } : readOpts
  }
  let readContext = (
    plugin: Plugin,
    options: ReadOpts = {},
    screened = false,
  ): ReadContext => {
    let authoritative = outsideRead()
    if (plugin.scope) {
      return { opts: options, tx: authoritative, vocab, screened }
    }
    let limited = (extra: ReadOpts = {}) =>
      scoped({
        ...options,
        ...extra,
        person: options.person,
        level: options.level,
        roles: options.roles,
        passes: options.passes,
        administrative: options.administrative,
      })
    let read: ReadTx['read'] = (q, o, comps) =>
      authoritative.read(q, limited(o), comps)
    let tx: ReadTx = {
      read,
      whole: read,
      get: (ids, comps, o) => authoritative.get(ids, comps, limited(o)),
    }
    return { opts: options, tx, vocab, screened }
  }
  // The same convenience a tool's arguments get (tool.ts `addressed`), applied
  // to a query string: wherever the query names an entity, an id a person can
  // type is resolved to the eid the store keys rows by (said.ts).
  let aim = addressing(vocab)

  // What a caller asks before reading by id: every plugin that knows how a
  // name becomes an eid, asked in turn, each about the ids no earlier plugin
  // resolved, and then the handles copied without their `#` (`bare`). It runs
  // outside any transaction — the caller is asking before it does anything.
  // An id some plugin recognised and none resolved names nothing, and is
  // refused here, once for every door: otherwise the caller reads it back as
  // an eid and a write mints an entity whose eid is `T-998`. One several
  // entities fit is refused too, naming them, so the caller can say which.
  // A reader's ids are asked under its scope (`scoped`, already applied to
  // `readOpts`), so an id names to it only what it may see: one naming what
  // is hidden from it names nothing, as one naming nothing does.
  //
  // What an id names follows from the stored rows, the reader's options and
  // the kind asked for, so while the store's revision holds
  // (`Storage.revision`) an id asked again is answered as it was, and the
  // plugins hear each id once. A plugin may look up every id, an eid too
  // (@yaks/alias keeps the eids a migration retired), and a computation
  // names the same eids in read after read: an inbox's summary names two
  // hundred in a hundred reads. A store that proves no revision is asked
  // every time.
  let answered: { at: unknown; ids: Map<string, Eid> } | undefined
  // How strictly an id is held to naming one entity (`Strict`): a caller's
  // ids and a write's refuse one naming nothing or several. A query's
  // (`aimed`) keeps one naming nothing as written, since a reference property
  // may store a string that is no entity's id (a letter's `mail.reply_to`
  // holding a Message-ID such as `outbox-1`), and the query asks for that
  // string. Prose (`named`) leaves out both: an id typed in a sentence that
  // names nothing, or several, is words.
  let address = (
    ids: string[],
    kind?: string,
    readOpts?: ReadOpts,
    strict: Strict = 'one',
  ): Map<string, Eid> | Promise<Map<string, Eid>> => {
    if (!ids.length || !plugins.some((p) => p.address) && !ids.some(handled)) {
      return new Map<string, Eid>()
    }
    return continuing(storage.revision?.(), (at) => {
      if (at === undefined) return resolve(ids, kind, readOpts, strict)
      if (answered?.at !== at || answered.ids.size > ANSWERED) {
        answered = { at, ids: new Map() }
      }
      let held = answered.ids
      // The call's own cancellation, turn and trace parent change no answer.
      let {
        signal: _signal,
        first: _first,
        keyed: _keyed,
        parent: _parent,
        ...asking
      } = readOpts ?? {}
      let as = JSON.stringify([kind ?? null, asking, strict]) + '\n'
      let fresh = [...new Set(ids.filter((id) => !held.has(as + id)))]
      return continuing(
        fresh.length
          ? resolve(fresh, kind, readOpts, strict)
          : new Map<string, Eid>(),
        (found) => {
          for (let id of fresh) held.set(as + id, found.get(id) ?? id)
          let out = new Map<string, Eid>()
          for (let id of ids) {
            let eid = held.get(as + id)!
            if (eid != id) out.set(id, eid)
          }
          return out
        },
      )
    })
  }
  // Every address plugin asked about `ids`, then the bare handles.
  let resolve = (
    ids: string[],
    kind?: string,
    readOpts?: ReadOpts,
    strict: Strict = 'one',
  ): Map<string, Eid> | Promise<Map<string, Eid>> => {
    let asks = plugins.flatMap((p) => p.address ?? [])
    let outside = outsideRead()
    let under = (o?: ReadOpts) => ({ ...readOpts, ...o })
    let read: ReadTx['read'] = (q, o, comps) =>
      outside.read(q as Taken, under(o), comps)
    let reader: ReadTx = readOpts?.visibility
      ? {
        ...outside,
        read,
        whole: read,
        get: (eids: Eid[], comps?: string[], o?: ReadOpts) =>
          outside.get(eids, comps, under(o)),
      }
      : outside
    let asked = each(
      asks,
      new Map<string, Eid | Eid[] | null>(),
      (at, ask) =>
        continuing(
          ask(reader, ids.filter((id) => at.get(id) == null), kind),
          (more) => new Map([...at, ...more]),
        ),
    )
    let all = continuing(asked, (at) =>
      continuing(
        bareHandles(reader, vocab, ids.filter((id) => at.get(id) == null)),
        (more) => new Map([...at, ...more]),
      ))
    // An id several entities fit names the one of the kind asked for, when
    // just one of them is: a tool that takes a topic means the topic.
    let told = continuing(all, (at) => {
      let several = [...at].flatMap(([id, eids]) =>
        Array.isArray(eids) ? [{ id, eids }] : []
      )
      if (!several.length || !kind || kind == 'entity' || !vocab.comp(kind)) {
        return at
      }
      return continuing(
        reader.read(and(
          eq('entity.eid', list(...several.flatMap(({ eids }) => eids))),
          present(kind),
          want('entity'),
        )),
        (rows) => {
          let of = new Set(rows.map((b) => b.entity.eid))
          let out = new Map(at)
          for (let { id, eids } of several) {
            let fit = eids.filter((eid) => of.has(eid))
            if (fit.length == 1) out.set(id, fit[0])
          }
          return out
        },
      )
    })
    return continuing(told, (at) => {
      let found = new Map<string, Eid>()
      let nothing: string[] = []
      let refusals: string[] = []
      for (let [id, eid] of at) {
        if (eid == null) {
          if (strict == 'one') nothing.push(id)
        } else if (typeof eid != 'string') refusals.push(fits(id, eid))
        else found.set(id, eid)
      }
      refusals.unshift(...nothing.map((id) => unnamed(id, vocab)))
      if (refusals.length && strict != 'words') {
        let message = refusals.join('; ')
        throw strict == 'cursor'
          ? cursorRefusal(`The .after value ${message}`)
          : new Refused(message)
      }
      return found
    })
  }

  // Texts as prose is stored (Graph.prose): the ids the store's Prose finds
  // in them asked as words in one read, and the texts handed back with those it
  // is sure of swapped for their eids.
  let prose = (
    texts: string[],
    was?: (string | undefined)[],
  ): string[] | Promise<string[]> => {
    let p = plugins.find((p) => p.prose)?.prose
    let ids = p ? [...new Set(texts.flatMap(p.typed))] : []
    if (!p || !ids.length) return texts
    return continuing(
      address(ids, undefined, undefined, 'words'),
      (at) => at.size ? p.stored(texts, at, outsideRead(), was) : texts,
    )
  }

  // The anchor belongs to the reader's visible graph, even when it is outside
  // the query's filter or the candidate ids supplied for this page.
  let anchor = (cursor: After, opts: ReadOpts): After | Promise<After> => {
    let id = 'n' in cursor ? String(cursor.n) : cursor.eid
    let missing = (): never => {
      throw cursorRefusal(`.after=${id} names nothing`)
    }
    let exact = (eid: Eid) => storage.get([eid], ['entity'], opts)
    if ('n' in cursor) {
      if (!vocab.prop('entity', 'num')) {
        throw cursorRefusal('This store does not number its entities')
      }
      return continuing(
        storage.read(
          and(eq('entity.num', cursor.n)),
          { ...opts, graves: true },
          ['entity'],
        ),
        (rows) => {
          let live = rows.filter((row) => !row.tombstone)
          let eids = (live.length ? live : rows).map((row) => row.entity.eid)
          if (!eids.length) return missing()
          if (eids.length > 1) {
            throw cursorRefusal(`The .after value ${fits(id, eids)}`)
          }
          return { kind: 'after', eid: eids[0] }
        },
      )
    }
    // An anchor with no number is said to have none, so the page reads no
    // numbered row past it (@yaks/sql `halved`).
    let anchored = (rows: Bundle[], eid: Eid): After =>
      vocab.prop('entity', 'num') &&
        (rows[0].entity as { num?: number | null }).num == null
        ? { kind: 'after', eid, unnumbered: true }
        : { kind: 'after', eid }
    return continuing(
      exact(id),
      (rows) =>
        rows.length ? anchored(rows, id) : continuing(
          address([id], undefined, opts, 'cursor'),
          (found) => {
            let eid = found.get(id)
            return eid
              ? continuing(
                exact(eid),
                (rows) => rows.length ? anchored(rows, eid) : missing(),
              )
              : missing()
          },
        ),
    )
  }

  let paged = (query: Query, readOpts?: ReadOpts): Query | Promise<Query> => {
    let ast = typeof query == 'string' ? parse(query) : query
    let cursor = ast.clauses.find((c) => c.kind == 'after')
    if (!cursor || aggregate(ast)) return query
    let { eids: _eids, ...opts } = readOpts ?? {}
    return continuing(
      anchor(cursor, opts),
      (resolved) =>
        resolved === cursor ? query : {
          ...ast,
          clauses: ast.clauses.map((c) => c === cursor ? resolved : c),
        },
    )
  }

  // A query with its ids addressed as its reader may (`address`), and its
  // words searched for as prose is stored (`worded`).
  let aimed = (query: Query, readOpts?: ReadOpts) => {
    if (
      readOpts?.person !== undefined &&
      (typeof query != 'string' || /\bme\b/.test(query))
    ) {
      let ast = typeof query == 'string' ? parse(query) : query
      let bound = withPerson(vocab, ast, readOpts.person)
      if (bound !== ast) query = bound
    }
    return continuing(
      aim(query, (ids: string[]) => address(ids, undefined, readOpts, 'query')),
      (q) => continuing(paged(q, readOpts), worded),
    )
  }

  // Words that type an id prose stores as an eid (`T-12`) are searched for
  // either way: as stored, which a body holds, and as typed, which a
  // transcript, a commit and a body written before keep.
  let worded = (query: Query): Query | Promise<Query> => {
    let p = plugins.find((p) => p.prose)?.prose
    if (!p || typeof query == 'string' && !p.typed(query).length) return query
    let ast: Clause = typeof query == 'string' ? parse(query) : query
    let said = words(ast).filter((w) => p.typed(w).length)
    if (!said.length) return query
    return continuing(prose(said), (stored) => {
      let as = new Map(said.map((w, i) => [w, stored[i]]))
      let out = map(ast, (c) => {
        if (c.kind != 'text') return c
        let to = as.get(c.value)
        return to && to != c.value
          ? { kind: 'or', clauses: [c, { ...c, value: to }] }
          : c
      })
      return out === ast ? query : out as Query
    })
  }

  let ask = (query: Query, readOpts?: ReadOpts): Query | Promise<Query> =>
    continuing(aimed(query, readOpts), (q) => {
      if (readOpts?.native || !askHooks.length) return q
      let hooks = askHooks.filter((p) =>
        !p.reads || p.reads(readOpts ?? emptyReadOpts)
      )
      if (!hooks.length) return q
      let ast = typeof q == 'string' ? parse(q) : q
      return continuing(
        each(hooks, ast, (at, p) => p.ask!(readContext(p, readOpts), at)),
        (out) => out === ast ? q : out,
      )
    })

  let answer = (
    bundles: Bundle[],
    readOpts?: ReadOpts,
    owner?: Plugin,
    mandatory = false,
    screened = false,
  ) => {
    if (!answerHooks.length) return bundles
    let hooks = answerHooks.filter((p) =>
      (p != owner || p.scope) && (!readOpts?.native || p.scope) &&
      (!mandatory || p.scope) &&
      (!p.reads || p.reads(readOpts ?? emptyReadOpts))
    ).sort((a, b) => Number(!!b.scope) - Number(!!a.scope))
    if (!hooks.length) return bundles
    return each(
      hooks,
      bundles,
      (at, p) => p.answer!(readContext(p, readOpts, screened), at),
    )
  }

  let rewrites = (readOpts?: ReadOpts) =>
    answerHooks.some((p) =>
      p.scope && (!p.reads || p.reads(readOpts ?? emptyReadOpts))
    ) ||
    !readOpts?.native && (
        askHooks.some((p) => !p.reads || p.reads(readOpts ?? emptyReadOpts)) ||
        answerHooks.some((p) =>
          !p.reads || p.reads(readOpts ?? emptyReadOpts)
        ) ||
        viewHooks.some((p) => !p.reads || p.reads(readOpts ?? emptyReadOpts))
      )

  type Viewed = { view: ReadView; owner: Plugin }
  let viewed = (query: Query, readOpts?: ReadOpts) => {
    if (readOpts?.native || !viewHooks.length) return null
    let hooks = viewHooks.filter((p) =>
      !p.reads || p.reads(readOpts ?? emptyReadOpts)
    )
    if (!hooks.length) return null
    return continuing(aimed(query, readOpts), (q) => {
      let original = typeof q == 'string' ? parse(q) : q
      return continuing(
        each(
          hooks,
          null as Viewed | null,
          (at, p) =>
            at ??
              continuing(
                p.view!(readContext(p, readOpts), original),
                (v) => v ? { view: v, owner: p } : null,
              ),
        ),
        (out) => out ? { ...out, view: { ...out.view, original } } : null,
      )
    })
  }
  let view = (query: Query, readOpts?: ReadOpts) =>
    continuing(viewed(query, readOpts), (out) => out?.view ?? null)

  // Candidates must reach the answer as whole bundles, before any final
  // shaping. Applying a caller's limit in storage could discard the only
  // entity whose reconstructed values pass its filter.
  let shaped = new Set([
    'fields',
    'every',
    'count',
    'distinct',
    'tally',
    'order',
    'limit',
    'after',
  ])
  let candidates = (v: ReadView, readOpts?: ReadOpts) =>
    continuing(
      storage.read({
        ...v.query,
        clauses: v.query.clauses.filter((c) => !shaped.has(c.kind)),
      }, { ...readOpts, native: true }),
      (rows) =>
        continuing(v.expand ? v.expand(rows) : rows, (expanded) =>
          continuing(answer(expanded, readOpts, undefined, true), v.answer)),
    )

  // The owning view already reconstructed its answer. Other plugins finish
  // the caller's projected bundles, just as they finish canonical reads.
  let readView = ({ view: v, owner }: Viewed, readOpts?: ReadOpts) =>
    continuing(candidates(v, readOpts), (bundles) => {
      let p = projection(v.vocab, v.original)
      let out = p
        ? flat(p.fold(matchRows(p.query, v.vocab, readOpts)(bundles)))
        : matcher(v.original, v.vocab, readOpts)(bundles).map(
          only(named(v.vocab, v.original)),
        )
      return answer(out, readOpts, owner)
    })

  let getTranslated = (eids: Eid[], comps?: string[], readOpts?: ReadOpts) => {
    if (
      readOpts?.native || !askHooks.length && !answerHooks.length ||
      !rewrites(readOpts)
    ) {
      return storage.get(eids, comps, readOpts)
    }
    if (!comps?.length) {
      return continuing(
        storage.get(eids, comps, readOpts),
        (out) => answer(out, readOpts),
      )
    }
    return continuing(ask(and(...comps.map(want)), readOpts), (q) => {
      let names = named(vocab, q, true)
      return continuing(
        storage.get(eids, names ? [...names] : undefined, readOpts),
        (out) => answer(out, readOpts),
      )
    })
  }

  let get = (eids: Eid[], comps?: string[], readOpts?: ReadOpts) => {
    if (!viewHooks.length || readOpts?.native || comps?.length === 0) {
      return getTranslated(eids, comps, readOpts)
    }
    let q = and(eq('entity.eid', list(...eids)), ...comps?.map(want) ?? [])
    return continuing(
      viewed(q, readOpts),
      (out) =>
        out
          ? continuing(
            storage.get(eids, undefined, readOpts),
            (bundles) =>
              continuing(
                continuing(
                  out.view.expand ? out.view.expand(bundles) : bundles,
                  (expanded) =>
                    continuing(
                      answer(expanded, readOpts, undefined, true),
                      out.view.answer,
                    ),
                ),
                (rows) =>
                  answer(
                    rows.filter((b) => eids.includes(b.entity.eid)).map(
                      only(comps ? new Set(comps) : null),
                    ),
                    readOpts,
                    out.owner,
                  ),
              ),
          )
          : getTranslated(eids, comps, readOpts),
    )
  }

  let readStored = (q: Query, readOpts?: ReadOpts, nested = false) => {
    let p = projection(vocab, q)
    if (p) {
      return continuing(
        storage.rows(p.query, readOpts),
        (rows) => flat(p.fold(rows)),
      )
    }
    let names = named(vocab, q, nested)
    return storage.read(q, readOpts, names ? [...names] : undefined)
  }

  let readPlain = (query: Query, readOpts?: ReadOpts) =>
    continuing(
      aimed(query, readOpts),
      (q) => readStored(q, readOpts, !!readOpts?.native),
    )

  let readTranslated = (
    query: Query,
    readOpts?: ReadOpts,
  ): Bundle[] | Promise<Bundle[]> => {
    if (viewHooks.length && !readOpts?.native) {
      return continuing(
        viewed(query, readOpts),
        (v) => v ? readView(v, readOpts) : readRenamed(query, readOpts),
      )
    }
    return readRenamed(query, readOpts)
  }
  let readRenamed = (query: Query, readOpts?: ReadOpts) => {
    if (!rewrites(readOpts)) return readPlain(query, readOpts)
    return continuing(
      ask(query, readOpts),
      (q) =>
        continuing(
          readStored(q, readOpts, !!readOpts?.native || q !== query),
          // Rows the store read under this read's scopes, whole or projected
          // onto their own entity's fields. A path through a reference reads
          // another entity's fields, which a scope's hooks still screen.
          (rows) =>
            answer(
              rows,
              readOpts,
              undefined,
              false,
              !projection(vocab, q)?.reaches.length,
            ),
        ),
    )
  }
  let read = askHooks.length || answerHooks.length || viewHooks.length
    ? readTranslated
    : readPlain

  let rowsPlain = (query: Query, readOpts?: ReadOpts) =>
    continuing(aimed(query, readOpts), (q) => storage.rows(q, readOpts))

  let rowsTranslated = (
    query: Query,
    readOpts?: ReadOpts,
  ): Row[] | Promise<Row[]> => {
    if (viewHooks.length && !readOpts?.native) {
      return continuing(
        view(query, readOpts),
        (v) =>
          v
            ? continuing(
              candidates(v, readOpts),
              matchRows(v.original, v.vocab, readOpts),
            )
            : rowsRenamed(query, readOpts),
      )
    }
    return rowsRenamed(query, readOpts)
  }
  let rowsRenamed = (query: Query, readOpts?: ReadOpts) => {
    if (!rewrites(readOpts)) return rowsPlain(query, readOpts)
    return continuing(ask(query, readOpts), (q) => {
      if (q === query) return storage.rows(q, readOpts)
      let before = typeof query == 'string' ? parse(query) : query
      let rewritten = typeof q == 'string' ? parse(q) : q
      let old = before.clauses.find((c) => c.kind == 'fields')
      let current = rewritten.clauses.find((c) => c.kind == 'fields')
      if (!old || !current) return storage.rows(q, readOpts)
      let columns = current.fields.map((f, i) => [
        f.path.join('.'),
        old.fields[i]?.path.join('.') ?? f.path.join('.'),
      ])
      return continuing(storage.rows(q, readOpts), rename)
      function rename(rows: Row[]): Row[] {
        return rows.map((row) => {
          let out = { ...row }
          for (let [from, to] of columns) {
            if (from != to && Object.hasOwn(row, from)) {
              delete out[from]
              out[to] = row[from]
            }
          }
          return out
        })
      }
    })
  }
  let rows = askHooks.length || answerHooks.length || viewHooks.length
    ? rowsTranslated
    : rowsPlain

  let label = labelQueries(vocab)
  return {
    address: (ids, kind, o) => address(ids, kind, o && scoped(o)),
    named: (ids) => address(ids, undefined, undefined, 'words'),
    prose,
    scope: scoped,
    ask: (q, o) => ask(q, scoped(o)),
    answer: (bs, o, screened) =>
      continuing(answer(bs, o, undefined, false, screened), label),
    view: (q, o) => view(q, scoped(o)),
    rewrites,
    read: (q, o) => continuing(read(q, scoped(o)), label),
    rows: (q, o) => {
      let opts = scoped(o)
      return continuing(rows(q, opts), (out) =>
        each(
          plugins.filter((p) =>
            p.answerRows && (!opts.native || p.scope) &&
            (!p.reads || p.reads(opts))
          ),
          out.map((row) =>
            Object.fromEntries(
              Object.entries(row).map((
                [path, value],
              ) => [path, labelQueryColumn(vocab, path, value)]),
            )
          ),
          (at, p) =>
            p.answerRows!(
              readContext(p, opts),
              typeof q == 'string' ? parse(q) : q,
              at,
            ),
        ))
    },
    get: (ids, comps, o) => continuing(get(ids, comps, scoped(o)), label),
    use: (registered) => {
      let plugin = readPluginIn(registered, vocab)
      plugins.push(plugin)
      // A plugin that addresses ids may answer what the others did not.
      if (plugin.address) answered = undefined
      if (plugin.ask) askHooks.push(plugin)
      if (plugin.answer) answerHooks.push(plugin)
      if (plugin.view) viewHooks.push(plugin)
      if (plugin.ask || plugin.answer || plugin.view) {
        read = readTranslated
        rows = rowsTranslated
      }
    },
  }
}

// Retained reads and writes restore the operation whose transaction they hold.
export let retained = <T extends ReadTx>(tx: T, owner: () => Context): T =>
  Object.fromEntries(
    Object.entries(tx).map((
      [name, method],
    ) => [
      name,
      typeof method != 'function' ? method : (...args: unknown[]) => {
        let at = owner()
        let inside = context(at.parent)
        return scope(
          inside?.channel == at.channel && live(at) ? inside : at,
          () => Reflect.apply(method, tx, args),
        )
      },
    ]),
  ) as T

// The query line a span keeps: masked, bounded, and none for a built tree.
let line = (q: Query) =>
  typeof q == 'string' ? mask(q).slice(0, 512) : undefined

/** Trace the shared read pipeline at its graph boundary. */
export let queries = (
  owner: () => object,
  reads: Pick<Reader, 'read' | 'rows' | 'get'>,
): Pick<Graph, 'read' | 'rows' | 'get'> => {
  let { read, rows, get } = reads
  return {
    read: (query, readOpts) => {
      let c = peek(owner())
      if (!c) return read(query, readOpts)
      return during(
        c.begin({
          kind: 'query',
          name: 'read',
          package: '@yaks/graph',
          parent: readOpts?.parent,
          query: line(query),
        }),
        () => read(query, readOpts),
        'ok',
        (out) => ({ rows: out.length }),
      )
    },
    rows: (query, readOpts) => {
      let c = peek(owner())
      if (!c) {
        return rows(query, readOpts)
      }
      return during(
        c.begin({
          kind: 'query',
          name: 'rows',
          package: '@yaks/graph',
          parent: readOpts?.parent,
          query: line(query),
        }),
        () => rows(query, readOpts),
        'ok',
        (out) => ({ rows: out.length }),
      )
    },
    get: (eids, comps, readOpts) => {
      let c = peek(owner())
      if (!c) return get(eids, comps, readOpts)
      return during(
        c.begin({
          kind: 'get',
          name: 'get',
          package: '@yaks/graph',
          parent: readOpts?.parent,
        }),
        () => get(eids, comps, readOpts),
        'ok',
        (out) => ({ input: eids.length, rows: out.length }),
      )
    },
  }
}

/** Branch `id`'s graph, from a graph's branches; refused for a graph with
 * none. */
export let branchOn =
  (branches?: GraphBranches) => (id: number): Promise<Graph> => {
    if (!branches) {
      throw new Refused(
        'this graph keeps no branches: its store keeps no history ' +
          '(list @yaks/journal with versions on)',
      )
    }
    return branches.on(id)
  }

/** A graph's reads, each one naming a `branch` read on that branch's graph
 * instead. */
export let branchReads = (
  own: Pick<Graph, 'read' | 'rows' | 'get'>,
  on: (id: number) => Promise<Graph>,
): Pick<Graph, 'read' | 'rows' | 'get'> => ({
  read: (q, o) => {
    if (o?.branch === undefined) return own.read(q, o)
    let { branch, ...rest } = o
    return on(branch).then((b) => b.read(q, rest))
  },
  rows: (q, o) => {
    if (o?.branch === undefined) return own.rows(q, o)
    let { branch, ...rest } = o
    return on(branch).then((b) => b.rows(q, rest))
  },
  get: (ids, comps, o) => {
    if (o?.branch === undefined) return own.get(ids, comps, o)
    let { branch, ...rest } = o
    return on(branch).then((b) => b.get(ids, comps, rest))
  },
})

/** A graph over committed storage: reads keep every registered hook, while
 * attempted writes refuse before preparation, admission or storage callbacks. */
export let graph = (opts: Options): Graph => {
  let refuse = (): never => {
    throw new Refused('a read-only graph cannot write')
  }
  let storage: Storage = { ...opts.storage, install: refuse, tx: refuse }
  let plugins = [...opts.plugins ?? []]
  let outside = detached(storage)
  let reads = reader({
    storage,
    vocab: opts.vocab,
    plugins,
    outside: () => {
      let at = context()
      return at ? retained(outside, () => at) : outside
    },
  })
  let { branches } = opts
  let g: Graph = {
    ...reads,
    ...branchReads(
      queries(() => g, opts.reader ?? reads),
      branchOn(branches),
    ),
    ...branches ? { branches } : {},
    vocab: opts.vocab,
    storage,
    outside,
    plugins,
    in: (ns, reader) => views(ns, reader),
    extend: () => false,
    worn: (comp, prop) => storage.worn?.(comp, prop) ?? false,
    revision: (comp) => storage.revision?.(comp),
    use: (plugin) => {
      plugins.push(plugin)
      reads.use(plugin)
      return g
    },
    apply: refuse,
    admit: refuse,
    book: refuse,
    install: refuse,
  }
  let views = namespaceViews(g)
  return g
}

export { type Agg, aggregate, type Reduced, reduced } from './aggregate.ts'
export {
  type Coverage,
  flat,
  named,
  only,
  project,
  type Projected,
  type Projection,
  projection,
} from './projection.ts'
export { transient, type TransientFrame, type Transients } from './transient.ts'

export { doomed } from './cascade.ts'
export { loosed } from './sustain.ts'

export { addressing, withPerson } from './said.ts'
