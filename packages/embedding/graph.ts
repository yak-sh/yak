// Where the vectors are kept and read: the `graph` export
// (`@yaks/embedding/graph`) — the vector table, which a writing host adds to its
// own database, the `.near` compiler the read path consults, and the
// reply a tool call that created something is answered with (./neighbours.ts).
// "The server" here means whichever process opened the graph and loaded this
// package.
//
// `.near=<entity>&.order=similar` is a query, so it has to be answerable
// wherever a query is asked — `GET /query`, a subscription, an MCP tool, the
// CLI — and not only where somebody remembered to pass the compiler an
// extension. That is what this export is for: a server that composed this
// plugin can ask for a neighbourhood, and one that did not gets the compiler's
// own refusal. Nobody wires it up by hand.
//
// This package declares no component. No client ever writes a vector: it is
// derived from text another package's vocabulary declares, it is never sent to
// a client, and no patch creates one — which is why the table is created in SQL
// here rather than by the store. The one thing `./vocab` does declare is the
// index's check (./tools.ts), which is a tool and not a component.

import type { Bundle, Comp, Graph, Hook, Plugin, Tx } from '@yaks/graph'
import { owe } from '@yaks/effects'
import { after } from '@yaks/fp'
import { queues } from './owed.ts'
import type { Reply } from '@yaks/tools'
import type { Derived, Extension, Selection } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { semantic } from './compile.ts'
import { type Statements, statements, type Stmt } from '@yaks/sql'
import { schema as tables } from './ddl.ts'
import { resolved } from './fields.ts'
import {
  chosen,
  type Lent,
  named,
  type Options,
  ready,
  spaceOf,
} from './options.ts'
export type { Options } from './options.ts'
import { type Hit, meaning as search, type MeaningOpts } from './search.ts'
import { type Host, neighbours } from './neighbours.ts'
import { hold } from './held.ts'
import { context, during, peek, scope } from '@yaks/trace'

/** The vector tables, which a writing host adds with the
 * rest of its composed schema. */
export let schema = (host?: { storage: { statements?: Statements } }): Stmt[] =>
  tables(host ? statements(host.storage).ownership : undefined)

/** The hook that embeds the text a write changed, once it has committed, on a
 * host that lends its drains (`sleeper`, ./sleeper.ts). A host that stays up
 * lends none: its `./service` reads the queue. It contributes no rule to
 * `apply()`: nothing a client writes is a vector, and the vectors are kept in
 * step with the text off the write path. */
export let plugins = (_host?: unknown, options: Options = {}): Plugin[] => {
  let { sleeper, pooled, owes } = options
  return [
    ...sleeper
      ? [{
        name: '@yaks/embedding',
        hooks: { effect: (bundles: Bundle[]) => sleeper.wrote(bundles) },
      }]
      : [],
    ...pooled && owes
      ? [{ name: '@yaks/embedding', hooks: { commit: owing(owes) } }]
      : [],
  ]
}

/** Whether a run of `embed_texts` is still to start, and so will read what is
 * queued now. One under way may have read the queue already. */
export let awaited = (tx: Pick<Tx, 'read'>): boolean | Promise<boolean> =>
  after(
    tx.read('.effect.handler=embed_texts&.effect.state=pending', {
      unordered: true,
    }, ['effect']),
    (runs) =>
      runs.some(({ effect }) => {
        let run = effect as Comp
        return !run.lease_owner && (!run.attempts || !!run.next)
      }),
  )

// A write that queues a text owes a run in its own transaction.
let owing = (owes: NonNullable<Options['owes']>): Hook =>
(
  bundles,
  tx,
  _error,
  context,
) => {
  let fields = owes()
  if (!fields || !queues(fields, bundles)) return bundles
  return after(awaited(tx), (waits) =>
    waits ? bundles : after(
      owe(tx, context, 'embed_texts', bundles[0].entity.eid),
      () => bundles,
    ))
}

/** The `.near` and `.order=similar` compiler, over the vectors this server
 * stores. One extension serves every query: it is told when a new one begins
 * (@yaks/sql `Begin`), so a neighbourhood never outlives the query that
 * resolved it.
 *
 * What it needs is the vector space, not the embedding function — compiling a
 * query reads the vector an entity already has and never embeds anything — so
 * a server still waiting for a key can still answer `.near` over whatever is
 * stored. Only a config that names no embedder at all has no space to rank in;
 * that one contributes no extension, and `.near` gets the compiler's own
 * refusal, unless the host lends an image index, which `.near` then ranks. */
export let extend = (
  host: {
    storage: { statements?: Statements }
    vocab?: Vocab
    derived?: Derived
    embedders?: Lent
  },
  options: Options = {},
): Extension[] => {
  let db = statements(host.storage)
  // Read as a query is compiled, since a lent embedder may arrive after.
  let space = named(options.embedder)
    ? {
      get model() {
        return spaceOf(options.embedder, host.embedders)!
      },
    }
    : null
  let text
  try {
    text = host.vocab
      ? resolved(chosen(host.vocab, options), host.derived)
      : undefined
  } catch {
    // An invalid text configuration waits, like the sweep's ready() result.
    return []
  }
  return space || options.image
    ? [semantic(db, space, {
      fields: text,
      image: options.image,
      limit: options.neighbours,
      floor: options.floor,
    })]
    : []
}

/** A phrase search ({@link meaning}), and the vector it ranks words by. */
export type Phrase = {
  (
    words: string,
    opts?: Pick<MeaningOpts, 'limit' | 'floor' | 'vector' | 'excerpts'> & {
      within?: string
    },
  ): Promise<Hit[]>
  /** undefined while there is no embedder to ask */
  embed: (words: string) => Promise<Float32Array | undefined>
}

/** A phrase search over this graph's vectors, among what the `within` filter
 * line admits where one is given (the storage's `screen` compiles it). `embed`
 * answers the vector it ranks words by, so several searches of the same words
 * embed them once, each given it as `vector`. Resolve
 * options and the rows they name on every call: the service may have started
 * embedding after a key or a provider arrived, without a new host or a new
 * search function. */
export let meaning = (
  host: {
    storage: {
      statements?: Statements
      screen?: (query: string) => Selection | null
    }
    vocab: Vocab
    graph: Pick<Graph, 'get'>
    derived?: Derived
    embedders?: Lent
  },
  options: Options = {},
): Phrase => {
  let db = statements(host.storage)
  let among = (within: string) => {
    let screen = host.storage.screen
    if (!screen) throw new Error('this storage cannot narrow a search')
    return () => screen(within)
  }
  let current = () => ready(host.vocab, options, host.graph, host.embedders)
  let find = async (
    words: string,
    opts: NonNullable<Parameters<Phrase>[1]>,
  ): Promise<Hit[]> => {
    let { within, ...rest } = opts
    let at = context()
    let now = await current()
    let embedder = now.embedder
    return embedder
      ? await scope(at, () =>
        search(
          db,
          resolved(now.text, host.derived),
          embedder,
          words,
          {
            ...rest,
            vocab: host.vocab,
            floor: rest.floor ?? options.floor,
            ...(within ? { screen: among(within) } : {}),
          },
        ))
      : []
  }
  // A span on the graph's channel, so the statements a search runs and its
  // embedding request are seen where the graph's own reads are: a read that
  // runs long names the step it is in (@yaks/cli read_activity.ts).
  let spanned = <T>(
    kind: 'query' | 'phase',
    name: string,
    run: () => Promise<T>,
    counts?: (value: T) => Record<string, number>,
  ): Promise<T> => {
    let c = peek(host.graph)
    if (!c) return run()
    let span = c.begin({ kind, name, package: '@yaks/embedding' })
    return during(span, run, 'ok', counts)
  }
  let embed = async (words: string): Promise<Float32Array | undefined> => {
    let at = context()
    let { embedder } = await current()
    return embedder &&
      await scope(
        at,
        () =>
          spanned('phase', 'embed', async () => await embedder.embed(words)),
      )
  }
  return Object.assign(
    (words: string, opts: NonNullable<Parameters<Phrase>[1]> = {}) =>
      spanned(
        'query',
        'meaning',
        () => find(words, opts),
        (hits) => ({ rows: hits.length }),
      ),
    { embed },
  )
}

/** Hold this graph's vectors in memory before the first search asks for them
 * (./held.ts), so a process answering many searches reads its copy before it
 * answers any, not during one. Nothing where no embedder names a space. */
export let preload = (
  host: { storage: { statements?: Statements }; embedders?: Lent },
  options: Options = {},
): () => void =>
() => {
  let model = spaceOf(options.embedder, host.embedders)
  if (model) hold(statements(host.storage), model)
}

/** What a direct tool call's answer carries beside the tool's own: for each
 * entity the call created, its nearest few of the same kind (./neighbours.ts),
 * so a twin is seen while it is being written. Nothing where the config says
 * `reply: false`. */
export let reply = (host: Host, options: Options = {}): Reply =>
  options.reply === false
    ? () => Promise.resolve([])
    : neighbours(host, options)
