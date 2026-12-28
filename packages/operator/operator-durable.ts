/**
 * The Operator's store over its object's own SQLite: composed from its
 * config through @yaks/host's assembly, its file fitted once a schema, its
 * vectors drained behind its work. A host names the config it composes, how
 * its facets load and what embeds its text; yaks.app's is
 * workers/yak/operator-store.ts.
 *
 * @module
 */
import { SESSIONS } from './operator-session-move.ts'
import type { Clock } from '@yaks/fp'
import type { Stmt } from '@yaks/sql'
import { add, bindStorage, statements } from '@yaks/sqlite'
import type { ReadOpts } from '@yaks/graph'
import { driver, type DurableStorage } from '@yaks/durable-object/sql'
import { bounded } from '@yaks/durable-object/ceiling'
import { type Composing, type Kept, kept } from '@yaks/durable-object/compose'
import type { effects } from '@yaks/effects'
import { blobSchema } from '@yaks/blob'
import { prefixes } from '@yaks/id'
import { REQUESTS } from './operator-request-move.ts'
import { CHANNELS } from './channel-move.ts'
import { PHONES } from './phone-move.ts'
import { CALLS } from './call-move.ts'
import { ESCALATIONS } from './operator-escalation-move.ts'
import { CLOSED } from './operator-chat-move.ts'
import { PRICE_WAKE } from './price-wake-move.ts'
import { SUMMARIES } from './operator-summary-move.ts'
import { ORACLES, PROJECTS } from './oracle-move.ts'
import { HUNG_OWNERS, OWNERS } from './operator-owner.ts'
import { HUNG_REPAIR } from './operator-owner-move.ts'
import { NUMBERED } from './operator-number-move.ts'
import { SPEAKERS } from './operator-speaker-move.ts'
import { MEMORY_OWNERS } from './operator-memory.ts'
import { SPACED } from './operator-root.ts'
import { HEARD_WAKES } from './operator-heard-wakes.ts'
import { TOLD } from './operator-told-move.ts'
import { MADE_DOCS } from './operator-docs.ts'
import { caught } from '@yaks/workerd/defects'
import { adopt, indexed, schema as ftsSchema, search } from '@yaks/fts'
import { installed, meta, type Opts, printOf, sole } from '@yaks/sqlite'
import {
  type Embedder,
  rekey,
  schema as vectorSchema,
  sleeper,
  texts,
  triggers as queueTriggers,
  watch as watchEmbedding,
} from '@yaks/embedding'
import type { Meaning } from '@yaks/host'
import { meaning } from '@yaks/embedding/graph'
import { type Reader, sight } from './operator-access.ts'
import {
  type Bound,
  operatorBinding,
  type OperatorStore,
} from './operator-store.ts'
import {
  inMemory,
  planFor,
  quietAway,
  ROLES,
  stepsAway,
  wordsFor,
} from './operator-plan.ts'
import type { Host, Load, VocabFacet } from '@yaks/host'
import type { Config } from '@yaks/host/config'
import type { Assembly } from '@yaks/host/assembly'
import type { Vocab } from '@yaks/vocab'

/** Where the file keeps the print of the schema it was last fitted to. */
export let FITTED = 'operator:fitted'

/** The revision of how the file is fitted, part of its print: a file fitted
 * when its search indexes were made only by the fitting holds no index over a
 * table a later write made, so this code fits it again and makes them. */
let FITTING = 3

/** Where the file keeps the embedding outage its drains are riding out
 * (@yaks/embedding `sleeper`). */
export let OUTAGE = 'operator:embedding-outage'

/** What the object lends its store's vectors: the embedder, and how it holds
 * a drain past a request and comes back for the rest (@yaks/embedding
 * `Sleeping`). Without one the store keeps no vectors, and its recall ranks
 * by words alone. */
export type Vectors = {
  clock?: Clock
  model: () => Embedder | null
  arm: (at: number) => Promise<void>
  hold?: (work: Promise<unknown>) => void
}

/** What the Operator's store is opened with, over an object's storage. */
export type Opened = [
  durable: DurableStorage,
  options?: Parameters<typeof effects>[1],
  lends?: Pick<Bound, 'senders' | 'chatters' | 'chatter' | 'bells'> & {
    /** the object's own name, where the runtime gave it */
    space?: string
    /** whether its `model` worker is left its conversations' steps too */
    steps?: boolean
  },
  vectors?: Vectors,
]

/** Opens the Operator's store over an object's storage. */
export type Opening = (...opened: Opened) => Promise<OperatorStore>

/** What @yaks/durable-object `composed` composes a space's object from, and
 * what its door makes of the graph that is bound. */
export type Composed = {
  config: Config
  load: Load
  composing: Pick<Composing, 'roles' | 'words' | 'keeping'>
  made: (host: Host, store: Kept) => OperatorStore
}

/** What one config's stores share, made once an isolate. */
export type Stores = {
  /** the words they speak, read without loading a graph facet */
  vocab: Vocab
  /** the series each kind is numbered in (@yaks/id `prefixes`) */
  numbers: ReturnType<typeof prefixes>
  plan: () => Promise<Assembly>
  /** the same composition over rows in memory (./operator-plan.ts) */
  memory: () => Promise<Assembly>
  /** what its storage is opened with, wherever its file is */
  reading: Pick<Opts, 'derived' | 'number' | 'over'>
  /** how an object composes the store */
  compose: (...opened: Opened) => Composed
  open: Opening
}

/** The Operator's stores as `config` composes them, with facets from `load`
 * and vectors made by `embedder`. */
export let operatorStores = ({ config, load, vocabFacets, embedder }: {
  config: Config
  load: Load
  vocabFacets: Record<string, VocabFacet>
  embedder: { provider: string; model: string }
}): Stores => {
  let words = wordsFor(config, vocabFacets)
  let operatorVocab = words.vocab

  // How the store numbers what it keeps: each entity in the series of the
  // letter its kind declares (@yaks/id `prefixes`), from 1, so a space's first
  // task is T-1 and its first goal V-1. A kind that declares none is its eid.
  let NUMBERS = prefixes(operatorVocab)

  // What the store reads a stored value through (each package's `derived`: a
  // blob's text, a session's status), and what the Operator finds what was said
  // in its own work by: an entry's text, a doc's title and body, a memory, by
  // its words (@yaks/fts) and by its meaning (@yaks/embedding). Pure in the
  // vocabulary, so made once an isolate, and with them the schema's print
  // (`operatorStore`).
  let derived = words.derived
  let text = indexed(operatorVocab)
  let meant = texts(operatorVocab, derived)
  // The search indexes and the embedding queue's triggers, kept over component
  // tables: each is made with the last table it rests on, by the write that
  // first names that component (@yaks/sqlite `over`), as an app's store makes
  // its own. A store fitted before any entry was written holds no `entry` table
  // to index then.
  let searches = new WeakMap<typeof operatorVocab, Stmt[]>()
  let searchSchema = (layout: typeof operatorVocab) => {
    let held = searches.get(layout)
    if (!held) {
      searches.set(
        layout,
        held = [
          ...ftsSchema(text, derived, layout),
          ...queueTriggers(meant),
        ],
      )
    }
    return held
  }
  let beside = () => [...blobSchema(), ...vectorSchema()]
  let prints = new WeakMap<typeof operatorVocab, string>()

  /** The Operator's store as its object composes it, made once an isolate. */
  let operatorPlan = planFor(config, load, words)

  // The same store where a bell is lent for its `model` worker: left what nobody
  // waits on, or its conversations' steps too.
  let quietConfig = quietAway(config), steppedConfig = stepsAway(config)

  /** The same composition over rows in memory (./operator-plan.ts
   * `inMemory`). */
  let memoryPlan = planFor(inMemory(config), load, words)

  /**
   * The Operator's store over its object's storage. Its schema is the code's,
   * so it is fitted once a schema: a wake whose print (the storage's own, which
   * carries its fitting's revision, and the blob and search statements beside
   * it, @yaks/sqlite `follow`) the file recorded runs no DDL and writes
   * nothing, under a new Worker version too: fitted once a Worker version, the
   * first wake on each deploy ran the schema's DDL and wrote its receipt before
   * its answer, though the Operator's words rarely change. The print is
   * rendered once an isolate, about 12 ms.
   */
  let compose = (
    durable: DurableStorage,
    options: Parameters<typeof effects>[1] = {},
    // `space` is the object's own name, where the runtime gave it.
    lends: Pick<Bound, 'senders' | 'chatters' | 'chatter' | 'bells'> & {
      space?: string
      /** whether its `model` worker is left its conversations' steps too */
      steps?: boolean
    } = {},
    vectors?: Vectors,
  ) => {
    let stack = !lends.bells?.model
      ? config
      : lends.steps
      ? steppedConfig
      : quietConfig
    let sql = driver(durable)
    let layout = bindStorage(sql, operatorVocab)
    let stood = false, fitted = false
    let marks = meta(sql)
    let held = () => ({ statements: statements(sql), fields: meant })
    // Its vectors, drained once a write that queued a text has committed and
    // from the object's alarm, the way an app's store drains its own.
    let swept = vectors && sleeper({
      texts: () => fitted ? held() : null,
      model: vectors.model,
      clock: vectors.clock,
      arm: (at) => vectors.arm(at),
      hold: vectors.hold,
      outage: {
        get: () => JSON.parse(marks.get(OUTAGE) ?? 'null'),
        set: (o) => marks.set(OUTAGE, JSON.stringify(o)),
      },
      report: (error, context) =>
        caught(error, { request: 'operator embedding', ...context }),
      log: (line, ...detail) => console.warn(`yak operator ${line}`, ...detail),
    })
    // The embedder @yaks/embedding asks for by name, made as it is asked.
    let embedders = (share?: (model: Embedder) => Embedder) => ({
      [embedder.provider]: () => {
        let model = vectors?.model() ?? null
        return model && share ? share(model) : model
      },
    })
    let { graphed, ...binding } = operatorBinding({
      embedding: { embedder, sleeper: swept },
      embedders: embedders(),
      marks,
      effects: options,
      ...lends,
      bells: lends.bells ?? {},
      stack: {
        kind: 'space',
        // Read once the file is fitted: a new one holds no marks before.
        get name() {
          return lends.space ?? marks.get(SPACED) ?? ''
        },
      },
    })
    let keeping = {
      ...binding,
      me: 'operator',
      store: {
        deferred: true,
        derived,
        number: NUMBERS,
        over: searchSchema,
        report: (error: unknown) =>
          caught(error, { request: 'operator store' }),
        schemaReady: () => stood,
      },
      extend: (sql: ReturnType<typeof driver>) => [search(text, sql)],
      fit: (store: Kept) => {
        let print = prints.get(layout)
        if (!print) {
          prints.set(
            layout,
            print = printOf(
              `operator:${FITTING}:${store.print()}`,
              [...beside(), ...searchSchema(layout)],
            ),
          )
        }
        let born = installed(sql) == null
        stood = !born && marks.get(FITTED) == print
        fitted = true
        if (stood) return
        // A vector table still keyed `entity` is renamed, never grown beside.
        rekey(statements(sql))
        let [broken] = add(sql, beside())
        if (broken) throw broken
        let left = store.install()
        adopt(sql, text, derived, { heal: false })
        // Tables standing before the queue's triggers were part of the schema
        // get them now, and every text they hold is owed its vector once.
        void watchEmbedding(statements(sql), meant)
        // A new file already stands after the moves of historical rows.
        if (born) {
          marks.setAll({
            ...left.length ? {} : { [FITTED]: print },
            [OWNERS]: 'done',
            [HUNG_OWNERS]: 'done',
            [HUNG_REPAIR]: 'done',
            [MEMORY_OWNERS]: 'done',
            [ORACLES]: 'done',
            [PROJECTS]: 'done',
            [HEARD_WAKES]: 'done',
            [NUMBERED]: 'done',
            [CHANNELS]: 'done',
            [ESCALATIONS]: 'done',
            [PHONES]: 'done',
            [CALLS]: 'done',
            [SUMMARIES]: 'done',
            [CLOSED]: 'done',
            [PRICE_WAKE]: 'done',
            [SESSIONS]: 'done',
            [REQUESTS]: 'done',
            [TOLD]: 'done',
            [MADE_DOCS]: 'done',
            [SPEAKERS]: 'done',
          })
        } else if (!left.length) marks.set(FITTED, print)
      },
    }
    let made = (host: Host, store: Kept): OperatorStore => {
      let made = graphed(host)
      return {
        ...made,
        ...swept ? { vectors: swept } : {},
        meaningFor: vectors && ((reader: Reader, share): Meaning => {
          let seen: ReadOpts = sight({ marks }, reader)
          let find = meaning({
            storage: {
              statements: store.statements,
              screen: (line) => store.screen(line, seen),
            },
            vocab: operatorVocab,
            derived,
            graph: made.g,
            embedders: embedders(share),
          }, { embedder })
          return (words, opts) =>
            find(words, { ...opts, within: opts?.within || '*' })
        }),
        marks,
        upkeep: store.upkeep,
        lettered: () => !sole(sql),
        waiting: () => bounded(durable).under(0.5),
      }
    }
    return {
      config: stack,
      load,
      composing: { roles: ROLES, words, keeping },
      made,
    }
  }

  // The same store with no object around it.
  let operatorStore: Opening = async (durable, ...opened) => {
    let { config, composing, made } = compose(durable, ...opened)
    let plan = await planFor(config, load, words)()
    let { host, store } = kept(plan, { ...composing.keeping, storage: durable })
    return made(host, store)
  }

  return {
    vocab: operatorVocab,
    numbers: NUMBERS,
    reading: { derived, number: NUMBERS, over: searchSchema },
    plan: operatorPlan,
    memory: memoryPlan,
    compose,
    open: operatorStore,
  }
}
