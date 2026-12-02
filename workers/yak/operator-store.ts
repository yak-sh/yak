import type { Stmt } from '@yaks/sql'
import type { ChatApps } from '@yaks/platform/operator-replies'
// The space's private work stays beside its builder, put back apart from any
// app's store (store_restore with `operator`, build.ts `/restore`).
// Its store is composed from its config (config.ts `operatorConfig`) through
// @yaks/host's assembly, as the Store object composes each kind it serves.
import { line } from '@yaks/query'
import { bindStorage, statements } from '@yaks/sqlite'
import type { Graph, ReadOpts, Storage } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { called, type Held, held } from '@yaks/id/graph'
import { drawing } from '@yaks/tools/readable'
import type { Extension } from '@yaks/sql'
import { driver, type DurableStorage } from '@yaks/durable-object/sql'
import { bounded } from '@yaks/durable-object/ceiling'
import { storage } from '@yaks/durable-object/store'
import { type Config, used } from '@yaks/host/config'
import type { Assembly } from '@yaks/host/assembly'
import type { Host } from '@yaks/host'
import { lent, planned } from '@yaks/durable-object/compose'
import { wordsOf } from '@yaks/host/words'
import { trialDoc } from '@yaks/trial/vocab'
import { deliverChild } from '@yaks/session'
import { type Effects, effects, expireDaily, type Handler } from '@yaks/effects'
import { type Blobs, blobSchema, memoryBlobs, sqliteBlobs } from '@yaks/blob'
import { prefixes } from '@yaks/id'
import { phoneTexts } from './phone-move.ts'
import { channeled, CHANNELS } from './channel-move.ts'
import { FILES, INTAKE } from './operator-file-marks.ts'
import { operatorDoc } from '@yaks/platform/operator-vocab'
import { deliverWatches, watchRecords } from '@yaks/platform/operator-watches'
import { spaceOf } from './operator-root.ts'
import { ORACLES, PROJECTS } from './oracle-move.ts'
import { OWNERS } from '@yaks/platform/operator-owner'
import { MEMORY_OWNERS } from '@yaks/platform/operator-memory'
import { due, soonest, tick } from '@yaks/wake'
import type { Watching } from './operator-schedules.ts'
import { HEARD_WAKES, WAKES, wakesJudged, wakesMoved } from './wake-move.ts'
import { TOLD } from './instructions-move.ts'
import { MADE_DOCS } from '@yaks/platform/operator-docs'
import { LINES } from './line-move.ts'
import { caught } from './defects.ts'
import { apart } from './lib/hops.ts'
import { RETRY, SLICE } from '@yaks/durable-object/alarm'
import { adopt, indexed, schema as ftsSchema, search } from '@yaks/fts'
import { installed, type Meta, meta, printOf, sole } from '@yaks/sqlite'
import {
  type Embedder,
  schema as vectorSchema,
  type Sleeper,
  sleeper,
  triggers as queueTriggers,
  watch as watchEmbedding,
} from '@yaks/embedding'
import { graph } from '@yaks/graph'
import type { Meaning } from '@yaks/host'
import { ranking, texts } from './embedding-read.ts'
import { type Reader, sight } from './operator-access.ts'
import { operatorConfig } from './config.ts'
import { load, vocabFacets } from './operator-load.ts'
import { vocabsOf } from './vocabs.ts'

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

/** Where the file says every entity it kept before it numbered them has
 * its number (number-move.ts). */
export let NUMBERED = 'operator:numbered'

/** Where the file says every file its tools made has its attachment rows
 * (output-move.ts): the pass's cursor while it goes on, `done` once it has. */
export let OUTPUTS = 'operator:outputs'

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
// names that facet: @yaks/mail's sending of its letters, and @yaks/chat's
// posting of its chat answers. The rest are the
// Operator's own code's to handle (operator-channels.ts `handleChannels`).
let ROLES = ['graph', 'effects'] as const
let plan = (config: Config) => async (): Promise<Assembly> =>
  (await planned(config, load, ROLES)())(words)

/** The Operator's store as its object composes it, made once an isolate. */
export let operatorPlan = plan(operatorConfig)

/** The same composition over rows in memory, where a body stays the text it
 * was written as: nothing there reads an address back as its text. */
export let memoryPlan = plan({
  plugins: operatorConfig.plugins!.map((plug) =>
    used(plug) == '@yaks/blob' ? { use: used(plug), facets: ['vocab'] } : plug
  ),
})

/** What the object lends its store's vectors: the embedder, and how it holds
 * a drain past a request and comes back for the rest (@yaks/embedding
 * `Sleeping`). Without one the store keeps no vectors, and its recall ranks
 * by words alone. */
export type Vectors = {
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
  lends: Pick<Bound, 'senders' | 'chatters' | 'chatter'> = {},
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
  let rank = vectors && ((opts?: ReadOpts) =>
    ranking(vectors.model, {
      ...held(),
      screen: (line) => store.screen(line, opts),
    }))
  let graphed = operatorGraph(plan, {
    vectors: swept,
    meaning: rank?.(),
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
      for (let stmt of beside()) sql.query(stmt)
      let left = store.install()
      adopt(sql, text, derived, { heal: false })
      // Tables standing before the queue's triggers were part of the schema
      // get them now, and every text they hold is owed its vector once.
      void watchEmbedding(statements(sql), meant)
      if (!left.length) marks.set(FITTED, print)
      // A new file holds nothing written before the rule that keeps owners,
      // nor any wake in the Operator's old words, nor one set before a
      // steered turn's wakes kept its mark.
      if (born) marks.set(OWNERS, 'done')
      if (born) marks.set(MEMORY_OWNERS, 'done')
      if (born) marks.set(ORACLES, 'done')
      if (born) marks.set(PROJECTS, 'done')
      if (born) marks.set(WAKES, 'done')
      if (born) marks.set(HEARD_WAKES, 'done')
      // Nor anything kept before it numbered what it keeps.
      if (born) marks.set(NUMBERED, 'done')
      if (born) marks.set(LINES, 'done')
      // Nor a file a tool made before its call attached it.
      if (born) marks.set(OUTPUTS, 'done')
      // Nor a line saying how its words came in the Operator's old word,
      // nor one naming its own files, nor an item in a word since renamed.
      if (born) marks.set(CHANNELS, 'done')
      if (born) marks.set(FILES, 'done')
      if (born) marks.set(INTAKE, 'done')
      // Nor an ask holding the text of the instructions it sent.
      if (born) marks.set(TOLD, 'done')
      // Nor a call's notes held only in an Update.
      if (born) marks.set(MADE_DOCS, 'done')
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
    meaningFor: rank && ((reader: Reader): Meaning => {
      let meaning = rank(sight({ g: graphed.g, marks }, reader))
      return (words, opts) =>
        meaning(words, { ...opts, within: opts?.within || '*' })
    }),
    marks,
    upkeep: store.upkeep,
    lettered: () => !sole(sql),
    waiting: () => bounded(durable).under(0.5),
  }
}

/** The Operator's work graph, and where its file keeps what was done to it
 * once (channel-move.ts `channeled`), which a store in memory has nowhere
 * to keep. */
export type OperatorStore = ReturnType<typeof operatorGraph> & {
  marks?: Meta
  upkeep?: () => number | null
  /** Whether its spine holds a number in each series, not one across them
   * all (@yaks/sqlite `sole`), which a stated pair needs. */
  lettered?: () => boolean
  /** Background passes share half the object's windows with schema upkeep. */
  waiting?: () => number
  /** its vectors' drains, where the object lends an embedder */
  vectors?: Sleeper
  /** meaning ranked only among what the reader can read in this store */
  meaningFor?: (reader: Reader) => Meaning
  /** where the logo of each integration named is drawn from, as the
   * platform keeps it (connections.ts `logosOf`), where the object lends it */
  logos?: (named: string[]) => Promise<Record<string, string | null>>
  /** The display names and locations of apps a chat can be sent from. */
  chatApps?: ChatApps
}

/** What a composition of the Operator's store is bound to: its storage, given
 * the clause compilers its plugins and `extend` add; where its bodies are
 * kept; the senders its letters leave through, by the name its config gives
 * (metered.ts `operatorPost`), and the chatters its chat answers are posted
 * through, by platform (chat.ts `chatters`); how the file is brought to its
 * schema; and its effects' options. */
export type Bound = {
  storage: (extend: Extension[]) => Storage
  blobs?: Blobs
  extend?: Extension[]
  senders?: Host['senders']
  chatters?: Host['chatters']
  chatter?: Host['chatter']
  fit?: () => void
  effects?: Parameters<typeof effects>[1]
  /** the drains of its vectors, which a committed write starts */
  vectors?: Sleeper
  /** words ranked by meaning among its texts (@yaks/host `meaning`) */
  meaning?: Meaning
}

/** The Operator's work graph, independent of its durable storage boundary:
 * `plan` bound to the storage `bound` lends. */
export let operatorGraph = (plan: Assembly, bound: Bound) => {
  // The store is no process host: nothing it composes runs a duty, holds a
  // secret or ends a process.
  let { host } = plan.bind({
    host: {
      ...lent('operator', bound.blobs ?? memoryBlobs()),
      senders: bound.senders ?? {},
      chatters: bound.chatters ?? {},
      chatter: bound.chatter,
      ...bound.meaning ? { meaning: bound.meaning } : {},
    },
    // A text a write changed is embedded once it has committed.
    ...bound.vectors
      ? {
        graph: (options: Parameters<typeof graph>[0]) =>
          graph({
            ...options,
            plugins: [
              ...options.plugins ?? [],
              { name: 'yak/embed', hooks: { effect: bound.vectors!.wrote } },
            ],
          }),
      }
      : {},
    storage: (_host, extend) => bound.storage(extend),
    extend: () => bound.extend ?? [],
    schema: () => bound.fit?.(),
    // Several runs at once: a person's next words, an email and a tool call
    // are taken while a session waits on its model. Each incarnation owes its
    // start-up runs as it first works the pool, so it takes up what the one
    // before it left held (@yaks/session `session_recover`).
    // What a package's effect writes back (a letter's outcome) is the
    // store's own write.
    effects: (host, disabled) =>
      effects(host.vocab, {
        singleOwner: true,
        startup: 'join',
        defer: true,
        max: 8,
        disabled,
        write: (bundles) => host.graph.apply(bundles, { trusted: true }),
        // No request waits on the pool, so none counts its trips (hops.ts).
        apart,
        ...bound.effects,
      }),
  })
  let known = naming(host.vocab, host.graph)
  return {
    g: host.graph,
    fx: host.fx,
    meaning: host.meaning,
    vocab: host.vocab,
    /** the chatter lent it for a platform (chat.ts `chatters`) */
    chatter: (via: string) => host.chatters?.[via] ?? host.chatter?.(via),
    known,
    // A tool's answer as its reader reads it (@yaks/tools `drawing`).
    readable: drawing(host.vocab, known),
  }
}

/**
 * What the store calls an entity, by eid (`T-2`). A reader that names the
 * eids reads only those. A reader without them can use the held series.
 */
let naming = (vocab: Vocab, g: Graph): Held => {
  let small = held(vocab, g)
  return (eids) => {
    let names = eids
      ? called(g, eids, vocab).then((ids) => (eid: string) => ids.get(eid))
      : small()
    return names.catch((error) => {
      caught(error, { request: 'operator ids' })
      return () => undefined
    })
  }
}

/**
 * The Operator's own effects (@yaks/platform/operator-vocab), and a trial round's run,
 * owed by every write from
 * the moment its store is made, before the Operator whose code runs them
 * (operator-channels.ts `handleChannels`) is: a commit owes runs only for
 * effects with code, so a request a new incarnation received before it had
 * made its Operator owed none, and was never taken up (T-150347). Each
 * stands in until the Operator's own replaces it; a run that starts before
 * then makes the Operator (`made`) and runs on its handler.
 */
export let owing = (fx: Effects, made: () => Promise<unknown>) => {
  // A trial round's run is the Operator's too (operator-trials.ts), and so
  // is what a wake set for a person asks (operator-schedules.ts).
  let own = [
    ...[operatorDoc, trialDoc].flatMap((doc) =>
      Object.entries(doc.$defs ?? {})
        .filter(([, def]) => (def as { effect?: boolean }).effect)
        .map(([id]) => id)
    ),
    'wake_run',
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
 * going at `until` finish. Answers when the next pending run it handles or the next
 * wake-up is due (ms since the epoch), now when the slice ended with one due,
 * or null when neither is.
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
): Promise<number | null> => {
  let upkeepWait = upkeep?.()
  let upkeepAt = upkeepWait == null
    ? null
    : Date.now() + Math.max(1000, upkeepWait)
  await phoneTexts(g)
  await channeled(g, marks)
  // A firing is the store's own write, as every other write the Operator
  // keeps of itself is. None fires until the store's wakes are in their
  // package's words (wake-move.ts), so none fires in words nothing runs,
  // nor until each set before steered turns marked theirs is judged
  // (heard-wake-move.ts), so none a stranger set runs unasked.
  let moved = wakesMoved(marks) && wakesJudged(marks)
  let { refused } = moved
    ? await tick(
      {
        read: (q, o) => g.read(q, o),
        apply: (b, o) => g.apply(b, { ...o, trusted: true }),
      },
      Date.now(),
      { watching, records: watchRecords },
    )
    : { refused: [] }
  for (let { wake, error } of refused) {
    caught(error, { request: 'operator wake', wake: wake.entity.eid })
  }
  await deliverWatches(g, () => spaceOf({ g, marks }))
  let run = await working({ g, fx }, until)
  let chats = await g.read(
    '.spawned.notice=true&!completed&.fields=entity.eid',
  )
  for (let chat of chats) {
    let next = await deliverChild(g, chat.entity.eid)
    if (next != null) run = run == null ? next : Math.min(run, next)
  }
  await expiring(g, until)
  // One that came due while the pool worked fires on the next alarm; one a
  // tick refused waits RETRY, rather than ringing the alarm at once again.
  let now = Date.now()
  let wake = (await due(g, now)).length
    ? now + (refused.length || !moved ? RETRY : 1000)
    : await soonest(g, now)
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
): Promise<number | null> => {
  // A pending run no handler here takes arms nothing: words declared before
  // their handler was (sessions' were, until the Operator ran on them).
  let handled = fx.slots().filter((s) => s.effect && s.run).map((s) => s.id)
  if (!handled.length) return null
  let seen = ''
  for (;;) {
    await fx.work(g, undefined, { until })
    await fx.idle()
    let [next] = await g.read(
      line`.effect.state=pending .effect.handler=${handled} .order=effect.next .limit=1`,
    )
    if (!next) return null
    let at = Date.parse(String((next.effect as { next?: string }).next)) ||
      Date.now()
    if (at <= Date.now() && Date.now() >= until) return Date.now()
    // A due run this pass left as it found it is nobody's to take here.
    let now = JSON.stringify(next)
    if (at > Date.now() || now == seen) return Math.max(at, Date.now() + 1000)
    seen = now
  }
}
