// The store as a mover's rule reaches it (./mover.ts `Moving`), over the
// storage, graph and declaration a host lends: its rows read in the shape they
// were left in, and patched as the kernel's own writes.
import { signed } from '@yaks/api'
import { blobRead } from '@yaks/blob'
import { type Graph, graph, type Taken } from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import { contractPaths } from '@yaks/lens'
import { journalPage } from '@yaks/journal/upgrade'
import { recordedValues, shed } from '@yaks/journal'
import type { Driver, Settled } from '@yaks/sql'
import {
  bindStorage,
  storage as sqliteStorage,
  versions,
  wordColumns,
} from '@yaks/sqlite'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { defect } from '@yaks/workerd/defects'
import type { Read, Write } from './app-declarations.ts'
import { appDerived, metaKeywords, numbered } from './manifest-words.ts'
import type { Moving, Rule } from './mover.ts'
import { contract, install, type Shape } from './store-schema.ts'
import type { StoreKind, StoreWords } from './store-words.ts'

/** What a host lends a rule to move its store's rows. */
export type MovingHost = {
  kind: StoreKind
  appDoc: StoreWords['appDoc']
  read: Read
  write: Write
  sql: Driver
  graph: Graph
  vocab: () => Vocab
  /** the shape of the store's own words */
  shape: () => Shape
  /** that shape widened by every word a branch adds */
  fitted: () => Shape
  /** whether the store keeps versions, so has no journal left to move */
  versioned: () => boolean
  history: Parameters<typeof journalPage>[0]['history']
  /** takes the store's rows as their first versions */
  seed: () => void
  tx: <T extends Settled>(body: () => T) => T
  /** runs a schema change whatever it costs the store's budget */
  take: <T>(body: () => T) => T
  /** the declaration to serve once the store has let go of what `next` drops */
  prepared: (next: string) => string
  /** runs a write as the kernel's own */
  trusting: <T>(body: () => T) => T
}

/** The words a move's source still holds in a store, composed with the
 * store's own: each word the store does not speak, and each property it does
 * not declare, whose table and column were raised there. Their tables are
 * found by the source's identities (@yaks/sqlite `wordColumns`), as the store
 * would have raised them. Undefined where the source holds nothing. */
let retired = (
  sql: Driver,
  vocab: Vocab,
  source: VocabDoc,
): Vocab | undefined => {
  let composed = (defs: NonNullable<VocabDoc['$defs']>) =>
    loadVocab([...vocab.docs, { ...source, $defs: defs }], metaKeywords)
  let unspoken = Object.fromEntries(
    Object.entries(source.$defs ?? {}).flatMap(([comp, schema]) => {
      let properties = Object.fromEntries(
        Object.entries(schema.properties ?? {}).filter(([prop]) =>
          !vocab.prop(comp, prop)
        ),
      )
      // A word the store still speaks, with no retired property, is read
      // as the store reads it.
      if (vocab.comp(comp) && !Object.keys(properties).length) return []
      return [[comp, { ...schema, properties }]]
    }),
  )
  if (!Object.keys(unspoken).length) return
  let asked = composed(unspoken), whole = true
  let held = Object.fromEntries(
    Object.entries(unspoken).flatMap(([comp, schema]) => {
      let columns = wordColumns(sql, asked, comp)
      let properties = Object.fromEntries(
        Object.entries(schema.properties).filter(([prop]) =>
          columns.includes(prop)
        ),
      )
      let kept = Object.keys(properties).length
      whole &&= kept == Object.keys(schema.properties).length
      // A retired word this store never raised a table for holds
      // nothing: left undeclared, the rule finds it unspoken here.
      if (!columns.length || vocab.comp(comp) && !kept) {
        whole = false
        return []
      }
      return [[comp, { ...schema, properties }]]
    }),
  )
  if (whole) return asked
  return Object.keys(held).length ? composed(held) : undefined
}

// The store's rows read and written in words it no longer speaks.
let regraphed = (host: MovingHost, vocab: Vocab): Graph => {
  let store = host.read('name') ?? undefined
  let derived = {
    ...blobRead(vocab),
    ...(host.kind == 'app' ? appDerived(vocab, blobRead(vocab)) : {}),
  }
  return graph({
    vocab,
    storage: sqliteStorage(host.sql, vocab, {
      counts: 'lazy',
      report: (error) => defect(error, { request: 'store', store }),
      schemaReady: () => true,
      over: (layout) => host.fitted().overFor(layout),
      derived,
      number: numbered(vocab),
    }),
    plugins: host.graph.plugins,
    report: (error, { phase, plugin }) =>
      defect(error, { request: `${plugin} ${phase}`, store }),
  })
}

/** The store as `rule` reaches it. The patch is the kernel's own write, and
 * its effects are pushed to `held` for the caller to run or drop. */
export let movingOf = (
  host: MovingHost,
  held: (() => void | Promise<void>)[],
  rule?: Rule,
): Moving => {
  let { read, sql } = host
  let old = rule?.source && retired(sql, host.vocab(), rule.source)
  // A source that adds nothing this store holds reads through the store's
  // own graph: composing the same words again would build a second one.
  let words = old ?? host.vocab()
  let g = old ? regraphed(host, old) : host.graph
  let app = read('app'), space = read('space')
  return {
    context: {
      store: read('name') ?? '',
      ...app ? { app } : {},
      ...space ? { space } : {},
    },
    read: (q, o) =>
      g.read(q as Taken, {
        native: true,
        storageOrder: o?.stored,
        graves: o?.graves,
      }),
    rows: (q) => g.rows(q as Taken, { native: true }),
    speaks: (comp, prop) =>
      prop
        ? !!words.prop(comp, prop)
        : !!words.comp(comp) || !!words.assoc(comp),
    apply: (patch) =>
      host.trusting(() =>
        g.apply(signed(patch, null), {
          trusted: true,
          deferEffects: (run) => void held.push(run),
        })
      ),
    purge: (eids) => purgeEntities(g, eids),
    tx: host.tx,
    journal: (after, n) =>
      // One that keeps versions has nothing left to move.
      host.versioned() ? { after, changes: 0, done: true } : journalPage(
        {
          driver: sql,
          vocab: host.vocab(),
          derived: host.shape().derived,
          history: host.history,
          seed: host.seed,
        },
        after,
        n,
      ),
    values: {
      count: () => recordedValues((s) => sql.query(s)),
      shed: (after, n) => {
        if (!host.versioned()) {
          throw new Error('these values are the only history the store has')
        }
        let vocab = host.vocab(), { derived } = host.shape()
        // Unbound, a file named by identities shows no version at all.
        let bound = bindStorage(sql, vocab)
        return shed(
          {
            rows: (s) => sql.query(s),
            vocab,
            told: versions(sql, bound, () => ({ derived })),
            stored: versions(sql, bound),
          },
          after,
          n,
        )
      },
    },
    drop: (paths) => {
      // A property its words no longer declare goes at once; a component,
      // or a property they still declare, leaves an app's declaration.
      let declared = (path: string) => {
        let [comp, prop] = path.split('.')
        return !prop || !!host.vocab().prop(comp, prop)
      }
      let undeclared = paths.filter((path) => !declared(path))
      if (undeclared.length) {
        let [error] = host.take(() => {
          contract(sql, undeclared.map((p) => p.split('.', 2).join('.')))
          return install(sql, host.shape())
        })
        if (error) throw error
      }
      paths = paths.filter(declared)
      if (!paths.length) return
      if (host.kind != 'app') {
        throw new Error(`cannot contract declared core property ${paths[0]}`)
      }
      let was = host.appDoc(read('vocab') ?? '{}')
      host.write(
        'vocab',
        host.prepared(JSON.stringify(contractPaths(was, paths))),
      )
    },
  }
}
