import { SESSIONS } from '@yaks/operator/operator-session-move'
import type { Clock } from '@yaks/fp'
import type { Stmt } from '@yaks/sql'
// The space's private work stays beside its builder, put back apart from any
// app's store (store_restore with `operator`, build.ts `/restore`).
// Its store is composed from its config (config.ts `operatorConfig`) through
// @yaks/host's assembly, as the Store object composes each kind it serves.
import { add, bindStorage, statements } from '@yaks/sqlite'
import type { Graph, ReadOpts } from '@yaks/graph'
import { driver, type DurableStorage } from '@yaks/durable-object/sql'
import { bounded } from '@yaks/durable-object/ceiling'
import { storage } from '@yaks/durable-object/store'
import { type Config, used } from '@yaks/host/config'
import type { Assembly } from '@yaks/host/assembly'
import { planned } from '@yaks/durable-object/compose'
import { wordsOf } from '@yaks/host/words'
import { trialDoc } from '@yaks/trial/vocab'
import { deliverChild } from '@yaks/session'
import { type Effects, effects, expireDaily, type Handler } from '@yaks/effects'
import { blobSchema, sqliteBlobs } from '@yaks/blob'
import { prefixes } from '@yaks/id'
import { phoneTexts } from '@yaks/operator/phone-move'
import { REQUESTS } from '@yaks/operator/operator-request-move'
import { channeled, CHANNELS } from '@yaks/operator/channel-move'
import { ESCALATIONS } from '@yaks/operator/operator-escalation-move'
import { CLOSED } from '@yaks/operator/operator-chat-move'
import { SUMMARIES } from '@yaks/operator/operator-summary-move'
import { operatorDoc } from '@yaks/operator/vocab'
import { watchRecords } from '@yaks/operator/operator-watches'
import { ORACLES, PROJECTS } from '@yaks/operator/oracle-move'
import { HUNG_OWNERS, OWNERS } from '@yaks/operator/operator-owner'
import { HUNG_REPAIR } from '@yaks/operator/operator-owner-move'
import { NUMBERED } from '@yaks/operator/operator-number-move'
import { SPEAKERS } from '@yaks/operator/operator-speaker-move'
import { MEMORY_OWNERS } from '@yaks/operator/operator-memory'
import { due, lapsed, soonest, tick, type Watching } from '@yaks/wake'
import { SPACED } from '@yaks/operator/operator-root'
import { HEARD_WAKES, wakesJudged } from '@yaks/operator/operator-heard-wakes'
import { TOLD } from '@yaks/operator/operator-told-move'
import { MADE_DOCS } from '@yaks/operator/operator-docs'
import { caught } from '@yaks/workerd/defects'
import {
  BACKSTOP,
  RETRY,
  SLICE,
  tick as pause,
} from '@yaks/durable-object/alarm'
import { adopt, indexed, schema as ftsSchema, search } from '@yaks/fts'
import { installed, meta, printOf, sole } from '@yaks/sqlite'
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
import { EMBEDDER } from './embedding-model.ts'
import { type Reader, sight } from '@yaks/operator/operator-access'
import { operatorConfig } from './config.ts'
import {
  type Bound,
  operatorGraph,
  type OperatorStore,
} from '@yaks/operator/operator-store'
import { load, vocabFacets } from './operator-load.ts'
import { vocabsOf } from '@yaks/host/vocabs'

// Its words alone, held to what its config names: read without loading any
// of its graph facets, and shared by every store the isolate opens.
let words = wordsOf(vocabsOf(operatorConfig, vocabFacets), undefined, {
  implicit: false,
})
export let operatorVocab = words.vocab

/** How the store numbers what it keeps: each entity in the series of the
 * letter its kind declares (@yaks/id `prefixes`), from 1, so a space's first
 * task is T-1 and its first goal V-1. A kind that declares none is its eid. */
export let NUMBERS = prefixes(operatorVocab)

/** Where the file keeps the print of the schema it was last fitted to. */
export let FITTED = 'operator:fitted'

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

/** The revision of how the file is fitted, part of its print: a file fitted
 * when its search indexes were made only by the fitting holds no index over a
 * table a later write made, so this code fits it again and makes them. */
let FITTING = 3

/** Where the file keeps the embedding outage its drains are riding out
 * (@yaks/embedding `sleeper`). */
export let OUTAGE = 'operator:embedding-outage'

// What it serves: its graph, and the effects of the packages whose config
// names that facet, but those it leaves to its workers (config.ts `workers`).
// The rest are the Operator's own code's to handle (operator-channels.ts
// `handleChannels`).
let ROLES = ['graph', 'effects'] as const
let plan = (config: Config) => async (): Promise<Assembly> =>
  (await planned(config, load, ROLES)())(words)

/** The Operator's store as its object composes it, made once an isolate. */
export let operatorPlan = plan(operatorConfig)

/** The same composition over rows in memory, where a body stays the text it
 * was written as: nothing there reads an address back as its text, and no SQL
 * keeps a vector. */
export let memoryPlan = plan({
  plugins: operatorConfig.plugins!
    .filter((plug) => used(plug) != '@yaks/embedding')
    .map((plug) =>
      used(plug) == '@yaks/blob' ? { use: used(plug), facets: ['vocab'] } : plug
    ),
})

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
export let operatorStore = async (
  durable: DurableStorage,
  options: Parameters<typeof effects>[1] = {},
  // `space` is the object's own name, where the runtime gave it.
  lends: Pick<Bound, 'senders' | 'chatters' | 'chatter' | 'bells'> & {
    space?: string
  } = {},
  vectors?: Vectors,
): Promise<OperatorStore> => {
  let plan = await operatorPlan()
  let sql = driver(durable)
  let layout = bindStorage(sql, operatorVocab)
  let stood = false, fitted = false
  let store!: ReturnType<typeof storage>
  let marks = meta(sql)
  let held = () => ({ statements: statements(sql), fields: meant })
  // Its vectors, drained once a write that queued a text has committed and
  // from the object's alarm (build.ts `#alarm`), the way an app's store
  // drains its own (graph.ts `#vectors`).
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
    [EMBEDDER.provider]: () => {
      let model = vectors?.model() ?? null
      return model && share ? share(model) : model
    },
  })
  let graphed = operatorGraph(plan, {
    embedding: { embedder: EMBEDDER, sleeper: swept },
    embedders: embedders(),
    blobs: sqliteBlobs(statements(sql)),
    storage: (extend) =>
      store = storage(durable, operatorVocab, {
        deferred: true,
        derived,
        number: NUMBERS,
        extend,
        over: searchSchema,
        report: (error) => caught(error, { request: 'operator store' }),
        schemaReady: () => stood,
      }),
    extend: [search(text, sql)],
    ...lends,
    bells: lends.bells ?? {},
    stack: {
      kind: 'space',
      // Read once the file is fitted: a new one holds no marks before.
      get name() {
        return lends.space ?? marks.get(SPACED) ?? ''
      },
    },
    fit: () => {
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
          [SUMMARIES]: 'done',
          [CLOSED]: 'done',
          [SESSIONS]: 'done',
          [REQUESTS]: 'done',
          [TOLD]: 'done',
          [MADE_DOCS]: 'done',
          [SPEAKERS]: 'done',
        })
      } else if (!left.length) marks.set(FITTED, print)
    },
    // How a run ended is written while the object is stopped too, so a run
    // that finished never runs again (@yaks/durable-object `bounded`).
    effects: {
      free: (write) => bounded(durable).free(write),
      ...options,
    },
  })
  return {
    ...graphed,
    ...swept ? { vectors: swept } : {},
    meaningFor: vectors && ((reader: Reader, share): Meaning => {
      let seen: ReadOpts = sight({ g: graphed.g, marks }, reader)
      let find = meaning({
        storage: {
          statements: store.statements,
          screen: (line) => store.screen(line, seen),
        },
        vocab: operatorVocab,
        derived,
        graph: graphed.g,
        embedders: embedders(share),
      }, { embedder: EMBEDDER })
      return (words, opts) =>
        find(words, { ...opts, within: opts?.within || '*' })
    }),
    marks,
    upkeep: store.upkeep,
    lettered: () => !sole(sql),
    waiting: () => bounded(durable).under(0.5),
  }
}

/**
 * The Operator's own effects (@yaks/operator/vocab), and a trial round's run,
 * owed by every write from
 * the moment its store is made, before the Operator whose code runs them
 * (operator-channels.ts `handleChannels`) is: a commit owes runs only for
 * effects with code, so a request a new incarnation received before it had
 * made its Operator owed none, and was never taken up (T-150347). Each
 * stands in until the Operator's own replaces it; a run that starts before
 * then makes the Operator (`made`) and runs on its handler.
 */
export let owing = (fx: Effects, made: () => Promise<unknown>) => {
  // A trial round's run is the Operator's too (@yaks/operator/operator-trials), and so
  // is what a wake set for a person asks (operator-schedules.ts), and taking
  // up a comment or telling of a task (@yaks/session `handling`), which
  // reach a store asleep.
  let own = [
    ...[operatorDoc, trialDoc].flatMap((doc) =>
      Object.entries(doc.$defs ?? {})
        .filter(([, def]) => (def as { effect?: boolean }).effect)
        .map(([id]) => id)
    ),
    'wake_run',
    'session_start',
    'session_comment',
    'session_watch',
    'session_knock',
  ]
  fx.handle(Object.fromEntries(own.map((id) => {
    let stand: Handler = async (...args) => {
      await made()
      let run = fx.slots().find((s) => s.id == id)?.run
      if (!run || run == stand) throw new Error(`nothing runs ${id}`)
      return run(...args)
    }
    return [id, stand]
  })))
}

/**
 * Work the store's pool until nothing is due or `until` passes, as the
 * object's alarm does: first each wake-up due fires (@yaks/wake `tick`), a
 * subscription only when its query's rows changed (read through `watching`);
 * then each session step is a run, and its commit owes the next; the steps
 * going at `until` finish, or go on beside it where `hold` takes them.
 * Answers when the next pending run it handles or the next wake-up is due (ms
 * since the epoch), now when the slice ended with one due, or null when
 * neither is.
 */
export let drain = async (
  { g, fx, marks, upkeep }: Pick<
    OperatorStore,
    'g' | 'fx' | 'marks' | 'upkeep'
  >,
  // An alarm is one invocation, whose CPU the runtime caps (wrangler.toml
  // `[limits]`, five minutes): a store whose sessions keep owing steps
  // (forks forking) is worked a slice an alarm.
  until = Date.now() + SLICE,
  // How a subscription's query is read as its person (operator.ts
  // `watching`); over this store where none is given.
  watching?: Watching,
  // Each phase run inside what measures it: a pass of the jeff Builder's
  // read 758k rows before its isolate was reset, and named no phase (bug
  // 39d70e26).
  measured: <T>(phase: string, run: () => Promise<T>) => Promise<T> = (
    _,
    run,
  ) => run(),
  // Given each step started, which the drain then leaves going: waited for, a
  // long tool call in one conversation held a line in another 71 s (T-10783).
  hold?: (run: Promise<unknown>) => void,
): Promise<number | null> => {
  // Each phase starts on a timer tick of its own. The phases run over the
  // object's own SQLite, which does no I/O, so back to back they held a
  // person's tool call on the same object seconds (bug c02ee7b4); the pause
  // between the alarm's works only came after the whole drain.
  let around = async <T>(phase: string, run: () => Promise<T>) => {
    await pause()
    return await measured(phase, run)
  }
  // The schema's upkeep is a phase too: it runs synchronously over the
  // object's SQLite, and a drain whose own rows were 394k named no phase
  // that read them (bug 39d70e26).
  let upkeepWait = upkeep
    ? await around('upkeep', () => Promise.resolve(upkeep()))
    : null
  let upkeepAt = upkeepWait == null
    ? null
    : Date.now() + Math.max(1000, upkeepWait)
  await around('phone texts', () => phoneTexts(g))
  await around('channels', () => channeled(g, marks))
  // A firing is the store's own write, as every other write the Operator
  // keeps of itself is. None fires until each set before steered turns marked
  // theirs is judged (operator-heard-wake-move.ts), so none a stranger set runs
  // unasked.
  let { refused } = wakesJudged(marks)
    ? await around('wakes', () =>
      tick(
        {
          read: (q, o) => g.read(q, o),
          apply: (b, o) => g.apply(b, { ...o, trusted: true }),
        },
        Date.now(),
        { watching, records: watchRecords },
      ))
    : { refused: [] }
  for (let { wake, error } of refused) {
    caught(error, { request: 'operator wake', wake: wake.entity.eid })
  }
  let run = await around('steps', () => working({ g, fx }, until, hold))
  let chats = await around(
    'children',
    async () =>
      await g.read('.spawned.notice=true&!completed&.fields=entity.eid'),
  )
  for (let chat of chats) {
    let next = await around('children', () => deliverChild(g, chat.entity.eid))
    if (next != null) run = run == null ? next : Math.min(run, next)
  }
  await around('expiry', () => expiring(g, until))
  // One that came due while the pool worked fires on the next alarm; one a
  // tick refused waits RETRY, rather than ringing the alarm at once again.
  // The reads of when to come back are a phase too: a drain's own rows
  // summed far past its phases' (bug 39d70e26).
  let now = Date.now()
  let wake = await around(
    'next wake',
    async () =>
      (await due(g, now)).length || (await lapsed(g, now)).length
        ? now + (refused.length || !wakesJudged(marks) ? RETRY : 1000)
        : await soonest(g, now),
  )
  let next = run == null ? wake : wake == null ? run : Math.min(run, wake)
  return upkeepAt == null
    ? next
    : next == null
    ? upkeepAt
    : Math.min(upkeepAt, next)
}

/** This process, as the retention pass's lease names its holder: minted at
 * the first pass, since a Worker may not make random values at load. */
let holder: string | undefined

/**
 * The store's daily retention pass (@yaks/effects `expireDaily`) in what the
 * slice leaves: only regenerable cache declarations expire. Session records,
 * tool results, hook pairings and trash remain until explicitly removed.
 * A pass the slice cuts off goes on at the next wake, which holds it as the
 * same process.
 */
let expiring = async (g: Graph, until: number) => {
  let left = until - Date.now()
  if (left <= 0) return
  try {
    await expireDaily(g, {
      owner: holder ??= crypto.randomUUID(),
      signal: AbortSignal.timeout(left),
    })
  } catch (e) {
    caught(e, { request: 'operator expire' })
  }
}

let working = async (
  { g, fx }: Pick<OperatorStore, 'g' | 'fx'>,
  until: number,
  hold?: (run: Promise<unknown>) => void,
): Promise<number | null> => {
  if (hold) {
    let moved = await fx.work(g, undefined, { until, hold })
    let now = Date.now()
    let next = await fx.next(g, now)
    // One due that would not start waits, rather than ringing at once again.
    if (next != null && next <= now && now < until && !moved) next = now + 1000
    // An object cut off while a step runs is rung again to take it up.
    return fx.running().length
      ? Math.min(next ?? Infinity, now + BACKSTOP)
      : next
  }
  for (let first = true;; first = false) {
    // A pass after the first hands the object back first (`drain`).
    if (!first) await pause()
    let moved = await fx.work(g, undefined, { until })
    await fx.idle()
    let now = Date.now()
    let next = await fx.next(g, now)
    if (next == null || next > now || now >= until) return next
    if (!moved) return now + 1000
  }
}
