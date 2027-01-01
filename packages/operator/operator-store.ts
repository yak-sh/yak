/**
 * The Operator's store as a graph, independent of where its rows are kept: its
 * composed plan bound to the storage, blobs, senders and chatters a host lends
 * it. An object binds it to its durable storage (./operator-durable.ts); a test
 * binds it to memory.
 *
 * @module
 */
import type { Source } from '@yaks/mail/sent'
import type { Graph, Storage } from '@yaks/graph'
import { writesFor } from './operator-stored-step.ts'
import type { Vocab } from '@yaks/vocab'
import type { Meta } from '@yaks/sqlite'
import type { Extension } from '@yaks/sql'
import type { Assembly, Binding } from '@yaks/host/assembly'
import type { Host, Meaning } from '@yaks/host'
import { lent } from '@yaks/durable-object/compose'
import type { Bells } from '@yaks/durable-object/rings'
import { type Effects, effects } from '@yaks/effects'
import { memoryBlobs } from '@yaks/blob'
import { called, type Held, held } from '@yaks/id/graph'
import { drawing } from '@yaks/tools/readable'
import type { Embedder, Sleeper } from '@yaks/embedding'
import type { Options as Embedding } from '@yaks/embedding/graph'
import type { Bundle } from '@yaks/graph'
import { caught } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import type { ChatApps } from './operator-replies.ts'
import type { Reader } from './operator-access.ts'
import type { Lent } from './routes.ts'

export {
  appLabels,
  arrivingLines,
  chatPart,
  intakeFailure,
  intakeRuns,
} from './operator-intake.ts'

/** The store's graph and what reads it: its effects, its words, what it
 * calls an entity and how a tool's answer reads. */
export type Graphed = {
  g: Graph
  fx: Effects
  meaning?: Meaning
  vocab: Vocab
  chatter: (via: string) => ReturnType<NonNullable<Host['chatter']>>
  known: Held
  readable: (answer: Bundle[]) => Promise<Bundle[]>
  /** its composed tools, made over one reader's sight of it (@yaks/host
   * `over`, @yaks/operator/operator-own) */
  over: Host['over']
  /** its plugins' routes, for its kernel (./routes.ts) */
  handler?: Host['handler']
  /** Lend those routes what they reach beyond the rows, once the Operator
   * can be made from this store. */
  lend: (doors: Lent) => void
}

/** The Operator's work graph, and where its file keeps what was done to it
 * once (channel-move.ts `channeled`), which a store in memory has nowhere
 * to keep. */
export type OperatorStore = Graphed & {
  /** Private history sources authorized for the person a turn serves. */
  sentSources?: (
    person: string,
    handles: string[],
  ) => Promise<{ handles: string[]; sources: Source[] } | undefined>
  /** When whoever wears a phone number now took it (@yaks/identity/sent). */
  numberSince?: (number: string) => Promise<string | undefined>
  marks?: Meta & { under?: (prefix: string) => [string, string][] }
  upkeep?: () => number | null
  /** Whether its spine holds a number in each series, not one across them
   * all (@yaks/sqlite `sole`), which a stated pair needs. */
  lettered?: () => boolean
  /** Background passes share half the object's windows with schema upkeep. */
  waiting?: () => number
  /** its vectors' drains, where the object lends an embedder */
  vectors?: Sleeper
  /** meaning ranked only among what the reader can read in this store */
  meaningFor?: (
    reader: Reader,
    share?: (model: Embedder) => Embedder,
  ) => Meaning
  /** where the logo of each integration named is drawn from, as the
   * platform keeps it (connection-reads.ts `logosOf`), where the object lends it */
  logos?: (named: string[]) => Promise<Record<string, string | null>>
  /** The display names and locations of apps a chat can be sent from. */
  chatApps?: ChatApps
}

/** What a composition of the Operator's store is lent, wherever its rows are:
 * the senders its letters leave through, by the name its config gives
 * (yaks.app's metered.ts `operatorPost`), the chatters its chat answers are
 * posted through, by platform (yaks.app's chat.ts `chatters`), and its
 * effects' options. */
export type Bound = {
  senders?: Host['senders']
  chatters?: Host['chatters']
  chatter?: Host['chatter']
  /** what its file keeps of the moves done to it, which say how its rows'
   * owners are read (./graph.ts `sighted`); none for a store kept nowhere */
  marks?: Pick<Meta, 'get'>
  effects?: Parameters<typeof effects>[1]
  /** who holds the recorded calls it runs, and whether another holder is over:
   * this process and the host's own rule unless said */
  calls?: (host: Host) => Pick<
    ReturnType<NonNullable<Binding['calls']>>,
    'owner' | 'gone'
  >
  /** what @yaks/embedding is given beside its config: the embedder its vectors
   * are made by, and their drains, which a committed write starts */
  embedding?: Pick<Embedding, 'embedder' | 'sleeper'>
  /** the embedders that names (@yaks/host `embedders`) */
  embedders?: Host['embedders']
  /** what rings each worker its config leaves effects to, by its name */
  bells?: Bells
  /** which stack a ring says has work */
  stack?: Host['stack']
}

/** The Operator's store as `host` composed it. `lend` hears what its routes
 * are lent, which a host asked by people alone lends none of. */
export let graphedOver = (
  host: Host,
  lend: Graphed['lend'] = () => {},
): Graphed => {
  let known = naming(host.vocab, host.graph)
  return {
    g: host.graph,
    fx: host.fx,
    meaning: host.meaning,
    vocab: host.vocab,
    /** the chatter lent it for a platform (yaks.app's chat.ts
     * `chatters`) */
    chatter: (via: string) => host.chatters?.[via] ?? host.chatter?.(via),
    known,
    // A tool's answer as its reader reads it (@yaks/tools `drawing`).
    readable: drawing(host.vocab, known),
    over: host.over,
    handler: host.handler,
    lend,
  }
}

/** What every composition of the Operator's store lends its plan, whatever
 * keeps its rows, and what it is once bound. */
export let operatorBinding = (bound: Bound): {
  host: Partial<Binding['host']>
  options: NonNullable<Binding['options']>
  calls: NonNullable<Binding['calls']>
  effects: NonNullable<Parameters<typeof effects>[1]>
  graphed: (host: Host) => Graphed
} => {
  let doors: Lent | undefined
  return {
    host: {
      senders: bound.senders ?? {},
      chatters: bound.chatters ?? {},
      chatter: bound.chatter,
      ...bound.stack ? { stack: bound.stack } : {},
      ...bound.embedders ? { embedders: bound.embedders } : {},
    },
    // What a wake set for a person asks is this store's to run, as them.
    options: (plugin, options) =>
      plugin == '@yaks/embedding'
        ? { ...options, ...bound.embedding }
        : plugin == '@yaks/wake'
        ? { ...options, run: true, singleOwner: true }
        : plugin == '@yaks/workflow'
        ? { ...options, author: writesFor }
        : plugin == '@yaks/operator'
        ? { ...options, lent: () => doors, marks: bound.marks }
        : plugin == '@yaks/durable-object' && bound.bells
        ? { ...options, workers: bound.bells }
        : options,
    // A wake's call is `wake_run`'s to run, as the person it is set for
    // (@yaks/wake), never the store's own runner's.
    calls: (host) => ({
      takes: (call) => !call.wake,
      ...bound.calls?.(host),
    }),
    // Several runs at once: a person's next words, an email and a tool call
    // are taken while a session waits on its model. Each incarnation owes its
    // start-up runs as it first works the pool, so it takes up what the one
    // before it left held (@yaks/session `session_recover`).
    effects: {
      startup: 'join',
      defer: (handler) => handler != 'session_tool',
      // A response's ten reads can use ten slots while its model and the
      // next inbound message are still running.
      max: 12,
      // No request waits on the pool, so none counts its trips (hops.ts).
      apart,
      ...bound.effects,
    },
    graphed: (host) => graphedOver(host, (lent) => void (doors = lent)),
  }
}

/** The Operator's work graph over any storage: `plan` bound to what `bound`
 * lends. An object's own SQLite is bound by @yaks/durable-object `kept`
 * instead (./operator-durable.ts). */
export let operatorGraph = (
  plan: Assembly,
  bound: Bound & {
    /** its storage, given the clause compilers its plugins and `extend` add */
    storage: (extend: Extension[]) => Storage
    extend?: Extension[]
    /** what makes its graph, where that is not one over `storage` here
     * (./operator-remote.ts) */
    graph?: Binding['graph']
  },
): Graphed => {
  let { host, options, calls, effects: pool, graphed } = operatorBinding(bound)
  // The store is no process host: nothing it composes runs a duty, holds a
  // secret or ends a process.
  return graphed(
    plan.bind({
      host: { ...lent('operator', memoryBlobs()), ...host },
      options,
      calls,
      storage: (_host, extend) => bound.storage(extend),
      extend: () => bound.extend ?? [],
      ...bound.graph ? { graph: bound.graph } : {},
      // What a package's effect writes back (a letter's outcome) is the
      // store's own write.
      effects: (host, disabled) =>
        effects(host.vocab, {
          depth: host.config.depth,
          singleOwner: true,
          disabled,
          write: host,
          ...pool,
        }),
    }).host,
  )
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
