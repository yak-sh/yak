import { after } from '@yaks/fp'
import { reworded, rewordedPath } from '@yaks/query'
import {
  type Namespace,
  namespaceOf,
  type Reader,
  type Vocab,
} from '@yaks/vocab'
import { type Bundle, type Comp, reserved } from './bundle.ts'
import type { ApplyOpts, Graph } from './graph.ts'
import type { Match } from './join.ts'
import type { Hook, Plugin, Tool } from './plugin.ts'
import type { Bound, Patch, Rule } from './rules.ts'
import {
  keepQueries,
  labelQueries,
  labelQueryColumn,
  relabelQueries,
} from './query-values.ts'
import type { Query, ReadOpts, ReadTx, Row, Tx } from './storage.ts'

let rekey = <T extends Record<string, unknown>>(
  row: T,
  key: (name: string) => string,
  value?: (name: string, current: unknown) => unknown,
): T => {
  let entries: [string, unknown][] | undefined
  let names = Object.keys(row)
  for (let i = 0; i < names.length; i++) {
    let name = names[i]
    let next = key(name)
    let was = row[name]
    let now = value ? value(name, was) : was
    if (!entries && (next !== name || now !== was)) {
      entries = names.slice(0, i).map((k) => [k, row[k]])
    }
    entries?.push([next, now])
  }
  return entries ? Object.fromEntries(entries) as T : row
}

type Names = {
  comp: (name: string) => string
  prop: (comp: string, prop: string) => string
  components: (names?: string[]) => string[] | undefined
  bundle: (row: Bundle) => Bundle
  bundles: (rows: Bundle[]) => Bundle[]
  read: (rows: Bundle[]) => Bundle[]
  write: (rows: Bundle[]) => Bundle[]
  query: <Q extends Query>(query: Q) => Q
  opts: (opts?: ReadOpts) => ReadOpts | undefined
  rows: (rows: Row[]) => Row[]
  match: (match: Match) => Match
}

let naming = (from: Vocab, to: Vocab): Names => {
  let comp = (name: string) => {
    let held = from.held(name)
    if (from === to) return held ?? name
    let id = held && from.comp(held)?.id
    let word = id && to.word(id)
    return word && 'comp' in word ? word.comp : held ?? name
  }
  let prop = (name: string, property: string) => {
    let info = from.prop(name, property)
    if (from === to) return info?.prop ?? property
    let word = info?.id && to.word(info.id)
    return word && 'comp' in word && word.prop || info?.prop || property
  }
  let fields = (name: string, value: unknown) =>
    value && typeof value == 'object' && !Array.isArray(value)
      ? rekey(value as Comp, (p) => prop(name, p))
      : value
  let components = (names?: string[]) => names?.map(comp)
  let bundle = (row: Bundle): Bundle =>
    rekey(
      row,
      (name) => reserved(name) ? name : comp(name),
      (name, value) =>
        name == '$was' && value
          ? rekey(value as NonNullable<Bundle['$was']>, comp, fields)
          : name == 'entity' || !reserved(name)
          ? fields(name, value)
          : value,
    )
  let query = <Q extends Query>(q: Q) => reworded(q, from, to)
  let path = (parts: string[]) =>
    rewordedPath(parts.join('.'), from, to).split('.')
  let match = (m: Match): Match => ({
    ...m,
    collections: m.collections.map(match),
    patterns: m.patterns.map((p) => ({
      ...p,
      filter: query(p.filter),
      gates: p.gates.map(comp),
      ensures: p.ensures.map(comp),
      writes: p.writes.map(comp),
      binds: p.binds.map((b) => ({ ...b, path: path(b.path) })),
      sets: p.sets.map((s) => ({
        ...s,
        comp: comp(s.comp),
        prop: prop(s.comp, s.prop),
      })),
    })),
  })
  let opts = (o?: ReadOpts): ReadOpts | undefined => {
    let scope = o?.visibility
    if (!scope) return o
    return {
      ...o,
      visibility: {
        ...scope.entity ? { entity: query(scope.entity) } : {},
        ...scope.components
          ? {
            components: Object.fromEntries(
              Object.entries(scope.components).map((
                [c, q],
              ) => [comp(c), query(q)]),
            ),
          }
          : {},
      },
    }
  }
  let rows = (found: Row[]): Row[] =>
    found.map((row) =>
      rekey(
        row,
        (path) => path.includes('.') ? rewordedPath(path, from, to) : path,
      )
    )
  let bundles = (bs: Bundle[]) => bs.map(bundle)
  let label = from === to ? labelQueries(to) : relabelQueries(from, to)
  let keep = keepQueries(from)
  return {
    comp,
    prop,
    components,
    bundle,
    bundles,
    read: (bs) => label(from === to ? bs : bundles(bs)),
    write: (bs) => bundles(keep(bs)),
    query,
    opts,
    rows,
    match,
  }
}

let readings = new WeakMap<Vocab, WeakMap<Vocab, ReturnType<typeof naming>>>()
export let namesBetween = (
  from: Vocab,
  to: Vocab,
): ReturnType<typeof naming> => {
  let there = readings.get(from)
  if (!there) readings.set(from, there = new WeakMap())
  let found = there.get(to)
  if (!found) there.set(to, found = naming(from, to))
  return found
}

// The transaction a facet receives still belongs to the same apply, including
// its gathered reads and write tracking.
export let transactionIn = <T extends ReadTx>(
  tx: T,
  store: Vocab,
  local: Vocab,
): T => {
  let inward = namesBetween(local, store)
  let outward = namesBetween(store, local)
  let read = outward.read
  let write = inward.write
  let writable = tx as unknown as Partial<Tx>
  return {
    ...tx,
    read: (q: Query, o?: ReadOpts, comps?: string[]) =>
      after(
        tx.read(
          inward.query(q) as never,
          inward.opts(o),
          inward.components(comps),
        ),
        read,
      ),
    get: (ids, comps, o) =>
      after(tx.get(ids, inward.components(comps), inward.opts(o)), read),
    ...tx.whole
      ? {
        whole: (q: Query, o?: ReadOpts) =>
          after(tx.whole!(inward.query(q) as never, inward.opts(o)), read),
      }
      : {},
    ...tx.about
      ? {
        about: (ids: string[], comps?: string[]) =>
          after(tx.about!(ids, inward.components(comps)), read),
      }
      : {},
    ...tx.bindings && store !== local
      ? {
        bindings: (matches: Match[], bundles: Bundle[], covers: string[]) =>
          tx.bindings!(
            matches.map(inward.match),
            write(bundles),
            covers.map(inward.comp),
          ),
      }
      : {},
    ...writable.patch
      ? { patch: (bs: Bundle[]) => writable.patch!(write(bs)) }
      : {},
    ...writable.book
      ? { book: (bs: Bundle[]) => writable.book!(write(bs)) }
      : {},
  } as T
}

export let namespaceOfPlugin = (
  plugin: { name: string; namespace?: Namespace | null },
): Namespace | undefined =>
  plugin.namespace === null
    ? undefined
    : plugin.namespace ?? { label: plugin.name }

// Write guards compare what the reader saw, even when a query is persisted
// as identities and returned in that reader's labels.
export const WRITE_READING: unique symbol = Symbol()
type ReadingWrite = ApplyOpts & { [WRITE_READING]?: Vocab }
export let writeReading = (opts: ReadingWrite): Vocab | undefined =>
  opts[WRITE_READING]

/** Tools receive the caller's graph in the package's reading and return their
 * bundles in the caller's reading again. */
export let toolIn = (tool: Tool, label: string): Tool => {
  let wrap = (run: Tool['run']): Tool['run'] => (call, graph, signal) => {
    let local = graph.in({ label })
    if (local === graph) return run(call, graph, signal)
    let inward = namesBetween(graph.vocab, local.vocab)
    let outward = namesBetween(local.vocab, graph.vocab)
    return after(
      run(inward.read([call])[0], local, signal),
      (bs) => namesBetween(graph.vocab, graph.vocab).read(outward.write(bs)),
    )
  }
  return {
    ...tool,
    run: wrap(tool.run),
    ...tool.recover ? { recover: wrap(tool.recover) } : {},
  }
}

/** Keep one facade for each distinct reading of the store. */
export let hookIn = (base: Graph, plugin: Plugin, run: Hook): Hook => {
  let vocab = base.vocab
  let ns = namespaceOfPlugin(plugin)
  let local = vocab.in(ns)
  // Store-owned hooks operate on the write pipeline's native records.
  if (plugin.namespace === null) return run
  let inward = namesBetween(local, vocab)
  let outward = namesBetween(vocab, local)
  let keep = local === vocab ? keepQueries(local) : inward.write
  let show = outward.read
  return Object.assign(
    (bs: Bundle[], tx: Tx, error?: unknown, ctx?: Parameters<Hook>[3]) => {
      let said = show(bs)
      return after(
        run(
          said,
          transactionIn(tx, vocab, local),
          error,
          ctx && {
            ...ctx,
            graph: base.in(ns),
          },
        ),
        keep,
      )
    },
    run.keys && { keys: run.keys.map(inward.comp) },
  )
}

export let ruleIn = (vocab: Vocab, plugin: Plugin, rule: Rule): Rule => {
  let local = vocab.in(namespaceOfPlugin(plugin))
  if (vocab === local) return rule
  let inward = namesBetween(local, vocab)
  let outward = namesBetween(vocab, local)
  let patch = (made: Patch): Patch => {
    let [row] = inward.bundles(
      keepQueries(local)([{ ...made, entity: { eid: '' } }]),
    )
    let { entity: _, ...rest } = row
    return rest as Patch
  }
  return {
    ...rule,
    match: inward.query(rule.match),
    ...rule.produce ? { produce: patch(rule.produce) } : {},
    ...rule.run
      ? {
        run: (bound: Bound) => {
          let [row] = labelQueries(local)([outward.bundle(bound)])
          return after(rule.run!({ ...row, Vocab: local } as Bound), (made) =>
            made && patch(made))
        },
      }
      : {},
  }
}

export let namespaceViews = (base: Graph): Graph['in'] => {
  let views = new Map<string, Graph>()
  return (ns?: Namespace, reader?: Reader): Graph => {
    if (base.vocab.in(ns, reader) === base.vocab) return base
    if (ns && !ns.id) {
      let declared = base.vocab.docs.find((doc) => doc.label === ns!.label)
      if (declared) ns = namespaceOf(declared) ?? ns
    }
    let key = JSON.stringify([ns, reader])
    let cached = views.get(key)
    if (cached) return cached
    let vocab = () => base.vocab.in(ns, reader)
    let into = () => namesBetween(vocab(), base.vocab)
    let out = () => namesBetween(base.vocab, vocab())
    let keep = (bs: Bundle[]) => into().write(bs)
    let show = (bs: Bundle[]) => out().read(bs)
    let wrap: Graph = {
      ...base,
      get vocab() {
        return vocab()
      },
      onVocabulary: base.onVocabulary &&
        ((changed) =>
          base.onVocabulary!((previous) => changed(previous.in(ns, reader)))),
      get outside() {
        return transactionIn(base.outside, base.vocab, vocab())
      },
      use: (plugin) => {
        base.use(
          plugin.namespace != null || !ns
            ? plugin
            : { ...plugin, namespace: ns },
        )
        return wrap
      },
      worn: (comp, prop) =>
        base.worn(into().comp(comp), into().prop(comp, prop)),
      revision: (comp) => base.revision(comp && into().comp(comp)),
      address: (ids, kind, o) =>
        base.address(ids, kind && into().comp(kind), into().opts(o)),
      scope: (o) => out().opts(base.scope(into().opts(o)))!,
      rewrites: (o) => base.rewrites(into().opts(o)),
      ask: (q, o) => {
        let canonical = into().query(q)
        return after(
          base.ask(canonical, into().opts(o)),
          (asked) => asked === canonical ? q : out().query(asked),
        )
      },
      view: (q, o) =>
        after(base.view(into().query(q), into().opts(o)), (view) => {
          if (!view) return view
          let reading = view.vocab.in(ns, reader)
          let names = namesBetween(view.vocab, reading)
          return {
            ...view,
            original: names.query(view.original),
            query: out().query(view.query),
            vocab: reading,
            dependencies: view.dependencies?.map(out().comp),
            expand: view.expand &&
              ((bs) => after(view.expand!(into().bundles(bs)), out().bundles)),
            answer: (bs) => after(view.answer(into().bundles(bs)), names.read),
          }
        }),
      answer: (bs, o, screened) =>
        after(base.answer(keep(bs), into().opts(o), screened), show),
      read: (q, o) =>
        after(base.read(into().query(q) as never, into().opts(o)), show),
      rows: (q, o) =>
        after(
          base.rows(into().query(q) as never, into().opts(o)),
          (found) =>
            out().rows(found).map((row) =>
              rekey(row, (path) =>
                path, (path, value) =>
                labelQueryColumn(vocab(), path, value, base.vocab))
            ),
        ),

      get: (ids, comps, o) =>
        after(base.get(ids, into().components(comps), into().opts(o)), show),
      admit: (bs, o) =>
        after(
          base.admit(
            keep(bs),
            {
              ...o,
              [WRITE_READING]: vocab(),
              overlay: o?.overlay && keep(o.overlay),
            } as typeof o,
          ),
          show,
        ),
      apply: (bs, o) =>
        after(
          base.apply(
            keep(bs),
            {
              ...o,
              [WRITE_READING]: vocab(),
              ...o?.below
                ? {
                  below: { ...o.below, query: into().query(o.below.query) },
                }
                : {},
              ...o?.receipt
                ? {
                  receipt: (applied: Bundle[]) =>
                    after(o.receipt!(show(applied)), keep),
                }
                : {},
            } as ReadingWrite,
          ),
          show,
        ),
      book: (bs, _, below) =>
        base.book(
          keep(bs),
          vocab(),
          below && { ...below, query: into().query(below.query) },
        ),
    }
    views.set(key, wrap)
    return wrap
  }
}

/** Bind read hooks to their owner's words while their registry keeps storage
 * queries and answers in the store's labels. */
export let readPluginIn = (plugin: Plugin, store: Vocab): Plugin => {
  let local = store.in(namespaceOfPlugin(plugin))
  if (store === local) return plugin
  let into = namesBetween(store, local)
  let out = namesBetween(local, store)
  let context = (ctx: import('./plugin.ts').ReadContext) => ({
    ...ctx,
    tx: transactionIn(ctx.tx, store, local),
    opts: into.opts(ctx.opts)!,
    vocab: local,
  })
  let show = (bs: Bundle[]) => labelQueries(local)(into.bundles(bs))
  let keep = (bs: Bundle[]) => out.bundles(keepQueries(local)(bs))
  return {
    ...plugin,
    ...plugin.reads ? { reads: (opts) => plugin.reads!(into.opts(opts)!) } : {},
    ...plugin.scope
      ? {
        scope: (ctx) =>
          out.opts({ visibility: plugin.scope!(context(ctx)) })?.visibility,
      }
      : {},
    ...plugin.address
      ? {
        address: (tx, ids, kind) =>
          plugin.address!(
            transactionIn(tx, store, local),
            ids,
            kind && into.comp(kind),
          ),
      }
      : {},
    ...plugin.ask
      ? {
        ask: (ctx, query) => {
          let asked = into.query(query)
          return after(plugin.ask!(context(ctx), asked), (next) =>
            next === asked ? query : out.query(next))
        },
      }
      : {},
    ...plugin.answer
      ? {
        answer: (ctx, rows) =>
          after(plugin.answer!(context(ctx), show(rows)), keep),
      }
      : {},
    ...plugin.answerRows
      ? {
        answerRows: (ctx, query, rows) =>
          after(
            plugin.answerRows!(
              context(ctx),
              into.query(query),
              into.rows(rows),
            ),
            out.rows,
          ),
      }
      : {},
    ...plugin.view
      ? {
        view: (ctx, query) =>
          after(plugin.view!(context(ctx), into.query(query)), (view) => {
            if (!view) return view
            let same = view.vocab === local
            return {
              ...view,
              query: out.query(view.query),
              original: same ? out.query(view.original) : view.original,
              vocab: same ? store : view.vocab,
              dependencies: view.dependencies?.map(out.comp),
              expand: view.expand &&
                ((bs) => after(view.expand!(show(bs)), keep)),
              answer: (bs) =>
                after(view.answer(show(bs)), (found) =>
                  same ? keep(found) : found),
            }
          }),
      }
      : {},
  }
}
