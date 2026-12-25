// What a config declares to this plugin, and the embedder it names. "The
// server" below means whichever process opened the graph and loaded this
// package.
//
// The vectors are this package's business; the model is not. So the config
// names one beside the plugin, the way a session names what serves it: a
// provider and a model, two choices. `./graph` needs the vector space the
// model names (a stored vector is only comparable with others in the same
// space), `./service` needs the embedding function itself:
//
// ```json
// { "use": "@yaks/embedding",
//   "with": { "embedder": { "provider": "ollama",
//                           "model": "granite-embedding-30m-english" },
//             "text": ["doc.title", "doc.body"] } }
// ```
//
// A provider reached over HTTP is a row in the graph, as it is for a chat
// (@yaks/model): `provider{name, base, api}` says where it answers and which
// API it speaks, and its `serves` edge to the `model` row says what it calls
// that model. Nothing here knows Ollama beyond the shape of its API
// (./remote.ts). The space is the model's own name, whoever serves it, so the
// same model moved to another provider keeps its vectors. A provider that runs
// in this process needs no row: `hash`, the offline embedder shipped here
// (instant, deterministic, and no model at all, which is what a development
// machine and a test want), or one a plugin beside this one lends its host by
// name (@yaks/model2vec lends `model2vec`), which this package knows nothing
// about beyond {@link Lent}.
//
// Missing config never prevents startup. A server that composes this plugin
// and has not been given a key, a provider row or a model yet is a server
// waiting for one: it starts, it stores no vectors, its check reports what it
// is waiting for, and the first pass after it arrives is the one that embeds.
// So nothing here throws: a config and the rows it names amount to a
// {@link Ready} value, read on every pass rather than once when the plugin is
// composed, which is what lets a key or a row written into the graph start the
// sweep without a restart.

import type { Bundle, Comp } from '@yaks/graph'
import { dead } from '@yaks/graph/bundle'
import { identityEid } from '@yaks/graph/identity'
import { MODEL, offeringIds, PROVIDER } from '@yaks/model'
import type { Observe } from '@yaks/outside'
import type { Vocab } from '@yaks/vocab'
import type { Embedder } from './embedder.ts'
import { hashEmbedder } from './embedder.ts'
import { type Field, fields, searched, unembedded } from './fields.ts'
import { type Api, type Fetch, remote } from './remote.ts'
import type { ImageIndex } from './image.ts'
import type { Sleeper } from './sleeper.ts'

/** An embedder, as a config names one: a provider and the model it serves. */
export type Named = {
  /** `hash` or an embedder lent by name in this process, or the name of a
   * `provider` row reached over HTTP */
  provider: string
  /** the `model` row's name, which names the vector space; for a lent
   * embedder, the model it loads; none for `hash` */
  model?: string
  /** keep this many leading coordinates (Matryoshka); a second width of one
   * model is a second space. For `hash`, how many buckets (default 64). */
  dim?: number
  /** a bearer token for a provider that wants one */
  key?: string
  /** the most characters sent for one vector (./remote.ts `CHARS`) */
  chars?: number
  /** how long to wait for one request, in milliseconds */
  timeout?: number
  /** the most inputs one request carries (./remote.ts `COUNT`) */
  count?: number
  /** the most characters one request carries (./remote.ts `LOAD`) */
  load?: number
  /** the fetch to call through: a test's */
  fetch?: Fetch
  /** the pauses before resending a failed call, in milliseconds */
  waits?: readonly number[]
}

/** What a config declares to `@yaks/embedding`. */
export type Options = {
  /** which embedder the vectors are made with — required, and its model
   * names the space every stored row is stamped with */
  embedder?: Named
  /** which text feeds a vector, as `comp.prop` pairs. The default is every
   * property the vocabulary marks `search: true` (./fields.ts `searched`). */
  text?: string[]
  /** how many neighbours a `.near` selects (default 8) */
  neighbours?: number
  /** the similarity a neighbour must reach to be one at all (default 0) */
  floor?: number
  /** how many queued entities one sweep takes (default 64, ./sweep.ts
   * `BATCH`); the next sweep follows at once while any are left */
  batch?: number
  /** how long an empty queue waits before the service looks again, in
   * milliseconds (default 3000) — how soon a new text is embedded */
  after?: number
  /** the clock the service times a model's outage by (default `Date.now`):
   * a test's */
  now?: () => number
  /** whether a tool call that made something is answered with its neighbours
   * (./neighbours.ts; default true). They are read with no reader's scope, so
   * a store whose readers see different rows says false. */
  reply?: boolean
  /** the drains of a host that sleeps between requests (./sleeper.ts), lent by
   * that host, which a committed write starts. A host that stays up runs
   * `./service` instead. */
  sleeper?: Pick<Sleeper, 'wrote'>
  /** whether the `embed_texts` effect embeds what is owed, instead of a service
   * or a `sleeper` */
  pooled?: boolean
  /** with `pooled`, the texts whose write owes a run, lent by the host: null
   * while it has no embedder */
  owes?: () => Field[] | null
  /** the private image index in a read that has authorized its use, lent by
   * the host that keeps one */
  image?: () => ImageIndex | undefined
}

/** Where the rows a config names are read: the graph's `get`, which leaves
 * out an entity that does not exist. */
export type Rows = {
  get: (eids: string[]) => Bundle[] | Promise<Bundle[]>
}

/** What the config amounts to: the embedder it names, or the single message
 * explaining why there is none yet. */
export type Ready = {
  /** the vector space — the model name stored on every row. It comes from the
   * config alone, so a query can rank `.near` over what is already stored
   * while the sweep is still waiting for a key. */
  model?: string
  /** the embedder itself: absent while the config is incomplete */
  embedder?: Embedder
  /** why there is none, for whoever asks — absent when there is one */
  waiting?: string
}

/** The embedders a host lends by name, each made from the `model` and `dim` a
 * config names; the embedder's `model` names its space. One that answers null
 * has none to lend yet, and is asked again at the next use. */
export type Lent = Readonly<
  Record<string, (said: { model: string; dim?: number }) => Embedder | null>
>

// The provider this package runs in its own process.
let HASH = 'hash'

// The APIs ./remote.ts speaks.
let APIS: Api[] = ['ollama', 'openai']

// The lent embedder a config names, made from its model and width.
let lentOf = (said: Named, lent?: Lent): Embedder | null | undefined =>
  said.model && Object.hasOwn(lent ?? {}, said.provider)
    ? lent![said.provider]({ model: said.model, dim: said.dim })
    : undefined

/** Whether a config names a vector space, asked without making a lent
 * embedder: a host may lend one only once it is open. */
export let named = (said?: Named): boolean =>
  !!said?.provider && (said.provider == HASH || !!said.model)

/** The space a config's vectors live in, from the config alone: the model,
 * and its width when it is cut. `undefined` where the config names none. */
export let spaceOf = (said?: Named, lent?: Lent): string | undefined =>
  !said?.provider
    ? undefined
    : said.provider == HASH
    ? hashEmbedder(said.dim).model
    : !said.model
    ? undefined
    : lentOf(said, lent)?.model ??
      (said.dim ? `${said.model}#${said.dim}` : said.model)

let live = (b: Bundle | undefined, comp: string): Comp | undefined =>
  b && !dead(b) ? b[comp] as Comp | undefined : undefined

// A provider row, the model row and the edge between them, read as an
// embedder, or what is missing.
let served = async (
  said: Named,
  rows: Rows,
  observe?: Observe,
): Promise<Embedder | string> => {
  let p = identityEid(PROVIDER, [said.provider])
  let m = identityEid(MODEL, [said.model!])
  let [current, former] = offeringIds(p, m)
  let got = new Map(
    (await rows.get([p, m, current, former])).map((b) => [b.entity.eid, b]),
  )
  let provider = live(got.get(p), PROVIDER)
  if (!provider) return `no provider called ${JSON.stringify(said.provider)}`
  let api = provider.api as Api | undefined
  if (!api || !APIS.includes(api)) {
    return `${said.provider} names no API this package speaks (` +
      `${APIS.join(', ')}) in \`provider.api\``
  }
  if (typeof provider.base != 'string' || !provider.base) {
    return `${said.provider} says nowhere to reach it in \`provider.base\``
  }
  let serves = live(got.get(current), 'serves') ??
    live(got.get(former), 'serves')
  if (!live(got.get(m), MODEL) || !serves) {
    return `${said.provider} serves no model called ${
      JSON.stringify(said.model)
    }`
  }
  return remote({
    ...said,
    api,
    base: provider.base,
    model: typeof serves.name == 'string' ? serves.name : said.model!,
    space: spaceOf(said),
    observe,
  })
}

/** The embedder a config and the rows it names amount to, or what it is
 * waiting for. Missing config means waiting: the server starts with no
 * vectors and begins embedding the moment what is missing appears. */
export let embedderOf = async (
  options: Options,
  rows: Rows,
  lent?: Lent,
  observe?: Observe,
): Promise<Ready> => {
  let said = options.embedder
  let model = spaceOf(said, lent)
  if (!said?.provider) {
    return {
      waiting:
        'no `embedder` is named — `{"provider": "hash"}` is the offline one, and a provider and a model are named beside the plugin',
    }
  }
  if (!model) {
    return { waiting: `${said.provider} is named with no \`model\`` }
  }
  if (said.provider == HASH) return { model, embedder: hashEmbedder(said.dim) }
  let own = lentOf(said, lent)
  if (own) return { model, embedder: own }
  if (own === null) {
    return { model, waiting: `the host has no ${said.provider} to lend yet` }
  }
  // A config that names a key but has no value for it is waiting: the
  // environment does not have one yet, and every request until it does would
  // be a 401 paid for once per entity. A config that names no key never
  // wanted one — a machine on your own network — and goes straight through.
  if ('key' in said && said.key == null) {
    return {
      model,
      waiting:
        `waiting for a key: ${said.provider} is named with one the environment has not got`,
    }
  }
  let made = await served(said, rows, observe)
  return typeof made == 'string'
    ? { model, waiting: made }
    : { model, embedder: made }
}

/** The fields a config chose, or every searched one. A name the vocabulary
 * does not declare is an error rather than a field that silently embeds
 * nothing. */
export let chosen = (vocab: Vocab, options: Options): Field[] => {
  if (!options.text) return fields(vocab, searched)
  return options.text.map((said) => {
    let [comp, prop, ...rest] = said.split('.')
    if (!prop || rest.length || !vocab.prop(comp, prop)) {
      throw new Error(
        `@yaks/embedding: \`text\` names ${
          JSON.stringify(said)
        }, which is not a declared comp.prop`,
      )
    }
    return { comp, prop, ...unembedded(vocab) }
  })
}

/**
 * Everything a pass needs, as the config and the rows stand at this moment:
 * the text a vector is made from, the embedder that makes it, and the message
 * to report when there is none.
 *
 * Read it on every pass rather than once when the plugin is composed. That is
 * what makes a key or a provider arriving late a server that starts embedding
 * instead of one that has to be restarted: @yaks/cli resolves `{"secret": …}`
 * each time it is asked for, so a key written into the graph is seen on the
 * next pass, and the rows are read again with it.
 *
 * A `text` name the vocabulary does not declare is the one thing here that
 * cannot wait: it is reported, and this plugin does nothing, which degrades the
 * same way a key that has not arrived does.
 */
export let ready = async (
  vocab: Vocab,
  options: Options,
  rows: Rows,
  lent?: Lent,
  observe?: Observe,
): Promise<Ready & { text: Field[] }> => {
  let text: Field[]
  try {
    text = chosen(vocab, options)
  } catch (error) {
    return { text: [], waiting: (error as Error).message }
  }
  return { text, ...await embedderOf(options, rows, lent, observe) }
}
