/**
 * @yaks/model is the interface between a conversation and whoever serves it:
 * the shape of a request, the shape of a reply, and the two entities a graph
 * stores about serving — `provider` and `model`. It implements no provider's
 * transport (`@yaks/model/step` carries a step between two hosts instead),
 * and it declares no component another package owns: `tool` belongs to
 * @yaks/tools and `artifact` to @yaks/blob, each composed beside this one.
 * A provider package ({@link https://jsr.io/@yaks/openai | @yaks/openai},
 * {@link https://jsr.io/@yaks/workers-ai | @yaks/workers-ai}) implements
 * {@link Model}; a conversation package (`@yaks/session`) turns its stored
 * transcript into {@link Item}s and calls it. Neither needs the other.
 *
 * ```ts
 * import { type Model, ModelError } from '@yaks/model'
 *
 * let fake: Model = (req) =>
 *   Promise.resolve({
 *     id: 'r1',
 *     model: req.model,
 *     items: [{ kind: 'assistant', text: `${req.items.length} items` }],
 *   })
 * ```
 *
 * An {@link Item} is provider-neutral on purpose: a user turn, an assistant
 * turn, a call the model asked for, the result it was given. The Responses API
 * encodes those four one way; a chat-completions API encodes them another; the
 * conversation should not have to know.
 *
 * A request may also ask typed {@link Questions} about the conversation, in
 * Jev's terms (a `noul`, a `choice`, a `score`), and the reply answers each by
 * name in {@link Reply.answers}. A graph records them as `questions` on the
 * asking entry and one `answer` per question.
 *
 * What a provider stores about a reply — an id that anchors the next request,
 * say — is that provider's own component, declared and written by its package
 * ({@link Model.mark}, {@link Model.vocab}) and read back by it
 * ({@link Model.anchor}). This interface carries the request, never the
 * provider's own bookkeeping.
 *
 * A model that throws a {@link ModelError} failed in a way the caller expects —
 * a refused request, a rate limit, a missing credential. Anything else it
 * throws is a bug, and the caller records it as one.
 *
 * @module
 */

import { after } from '@yaks/fp'
import type { Grade } from './route.ts'
import type {
  Bundle,
  Comp,
  Derive,
  Eid,
  Hook,
  Plugin,
  ReadTx,
} from '@yaks/graph'
import { dead } from '@yaks/graph/bundle'
import { eidOf, identityEid, minted } from '@yaks/graph/identity'
import { Refused } from '@yaks/graph/errors'
import type { VocabDoc } from '@yaks/vocab'
import { edgeEid } from '@yaks/edge'
import type { Artifact } from '@yaks/blob'
import {
  MODEL,
  modelDoc,
  type Price,
  PROVIDER,
  type Usage,
  weigh,
} from './vocab.ts'
import type { MediaReceipt } from './media.ts'
import { listLabel, listPrice } from './prices.ts'
export { listLabel, listPrice } from './prices.ts'
export { deferredModel } from './deferred.ts'
export { windows } from './windows.ts'
export { declined, gone, type Link, onward, refused } from './onward.ts'
export { type ModelResult, type ModelResults, modelResults } from './results.ts'
export { message } from './message.ts'
export {
  type Offer,
  offerFor,
  offering,
  offeringIds,
  offers,
  serving,
} from './offers.ts'
export type { Lent, Native, ProviderFacet, Spending } from './provider.ts'
export {
  type Executor,
  type FrozenInference,
  type FrozenModelRequest,
  frozenRequest,
  infer,
  type Inference,
  type InferenceHost,
  type InferenceKernel,
  type InferenceReceipt,
  inferenceReply,
  type Reread,
  sourcedBy,
  sourcedBytes,
  thawedRequest,
} from './inference.ts'
export {
  generatedBytes,
  generatedMedia,
  type MediaReceipt,
  type MediaReceipts,
  mediaReceipts,
  type MediaRecord,
  mediaRoom,
  type MediaStore,
  receivedMedia,
  recoveredMedia,
} from './media.ts'

export {
  contextTokens,
  COST,
  dollars,
  hourly,
  type Long,
  MODEL,
  modelDoc,
  PRICE,
  type Price,
  promptTokens,
  PROVIDER,
  RATE_LIMIT,
  tier,
  USAGE,
  type Usage,
  weigh,
} from './vocab.ts'
export {
  attribute,
  generated,
  merged,
  type Paid,
  type Part,
} from './attribute.ts'
export {
  type Affordable,
  affordable,
  charged,
  FRAMING,
  likely,
  measured,
  promptBound,
  requestBound,
  requestBytes,
  retained,
} from './afford.ts'
export { cachedPrefixExpires, cacheExpiry, prefixCacheMark } from './cache.ts'
export { acknowledged, began, submitCall, submitted } from './submission.ts'
export type { CacheContext } from './cache.ts'
import type { CacheContext } from './cache.ts'
import type { Affordable } from './afford.ts'

export {
  accountEid,
  accountHome,
  ACCOUNTS,
  creditOverage,
  dry,
  exhausted,
  limitEid,
  limitRows,
  metering,
  rateReadings,
  resetSaid,
  signingIn,
  spent,
} from './limits.ts'
export type { Limit, Runner } from './limits.ts'
import type { Limit } from './limits.ts'
export let TOOL = 'tool'
export let QUESTIONS = 'questions'
export let ANSWER = 'answer'
export let RESPONSE = 'response'
/** The {@link ModelError} code of a request whose {@link Request.anchor} the
 * provider no longer holds: asked again with the whole conversation, it
 * passes. */
export let UNANCHORED = 'unanchored'

let byName = {
  [PROVIDER]: eidOf(modelDoc, PROVIDER),
  [MODEL]: eidOf(modelDoc, MODEL),
}
let modelIds = (comp: string, name: string): Eid[] => [
  byName[comp](name),
  identityEid(comp, [name]),
]
let namedRow = (held: Map<Eid, Bundle>, comp: string, name: string) =>
  modelIds(comp, name).map((eid) => held.get(eid)).find((row) => row?.[comp])

/**
 * A provider or a model named where an eid is expected: `gpt-6-astra` in
 * `using.model`. Each one's eid is derived from its name (the `identity`
 * keyword), so the lookup is one read of the ids the name would have, no scan.
 * A name both a provider and a model hold is refused rather than guessed.
 */
export let addressed = (
  tx: ReadTx,
  ids: string[],
): Map<string, Eid> | Promise<Map<string, Eid>> => {
  let ask = [...new Set(ids)].filter((id) =>
    id && !id.startsWith('$') && !minted(id)
  )
  let at = (id: string) => modelIds(PROVIDER, id).concat(modelIds(MODEL, id))
  return after(tx.get(ask.flatMap(at), [PROVIDER, MODEL]), (rows) => {
    let live = new Map(
      rows.filter((b) => !dead(b)).map((b) => [b.entity.eid, b]),
    )
    let found = new Map<string, Eid>()
    for (let id of ask) {
      let provider = namedRow(live, PROVIDER, id)
      let model = namedRow(live, MODEL, id)
      if (provider && model) {
        throw new Refused(`${id} names both a provider and a model`)
      }
      let row = provider ?? model
      if (row) found.set(id, row.entity.eid)
    }
    return found
  })
}

// Callers send catalogue eids in using{model, provider}. Keep their published
// addresses during expansion, and recognize UUID-derived rows already held.
let catalogueId = (comp: string): Derive => {
  let by = (f: (name: string) => Eid): Derive => ({ name }) =>
    typeof name == 'string' && name ? f(name) : ''
  return Object.assign(by((name) => identityEid(comp, [name])), {
    former: by(byName[comp]),
  })
}

/** Model vocabulary and catalogue name resolution. */
export let models = (): Plugin => ({
  name: '@yaks/model',
  vocab: [modelDoc],
  address: addressed,
  derive: { [MODEL]: catalogueId(MODEL), [PROVIDER]: catalogueId(PROVIDER) },
  hooks: { normalize: requesting },
})

/** One line of a conversation as a model sees it. An image's or document's
 * `source`, where its host gives one, names where the host reads its bytes
 * again, so a request frozen for an executor keeps that in their place
 * (`frozenRequest`). */
export type Item =
  & (
    | {
      kind: 'image'
      bytes: Uint8Array
      mediaType: string
      label: string
      source?: string
    }
    /** a document the model reads as it is, such as a PDF; a provider that
     * reads none refuses the request */
    | {
      kind: 'document'
      bytes: Uint8Array
      mediaType: string
      label: string
      /** Original filename, including its extension, separate from display text. */
      filename?: string
      source?: string
    }
    | { kind: 'instruction'; text: string }
    | { kind: 'user'; text: string }
    | { kind: 'assistant'; text: string; id?: string }
    /** a tool call the model asked for: its id, the tool, the arguments as JSON */
    | { kind: 'call'; id: string; name: string; args: string }
    /** what the tool answered, by the call's id */
    | { kind: 'result'; id: string; output: string }
  )
  & {
    /** Who supplied these words, independent of the provider's turn role.
     * Prompt assembly renders this before handing items to any provider. */
    from?: string
  }

/** What a model can be asked to write. */
export type Modality = 'text' | 'image' | 'audio' | 'video'

const MODALITIES: readonly unknown[] = ['text', 'image', 'audio', 'video']

/** The modalities a stored row names, the words no model writes left out.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { modalitiesOf } from '@yaks/model'
 *
 * assertEquals(modalitiesOf(['video', 'smell']), ['video'])
 * assertEquals(modalitiesOf('video'), undefined)
 * ```
 */
export let modalitiesOf = (value: unknown): Modality[] | undefined =>
  Array.isArray(value)
    ? value.filter((v): v is Modality => MODALITIES.includes(v))
    : undefined

/** The outputs a caller may start no model for, and why, in words for whoever
 * asked: a client whose own rules forbid generated media carries one, and the
 * work it starts keeps it (`withholds`). */
export type Withholds = { outputs: Modality[]; why: string }

/** Why a model making `outputs` may not be asked under `withholds`, or
 * nothing where it may.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { withheld } from '@yaks/model'
 *
 * let withholds = { outputs: ['image' as const], why: 'Draw it elsewhere.' }
 * assertEquals(withheld(withholds, ['text', 'image']), 'Draw it elsewhere.')
 * assertEquals(withheld(withholds, ['text']), undefined)
 * assertEquals(withheld(undefined, ['image']), undefined)
 * ```
 */
export let withheld = (
  withholds: Withholds | undefined,
  outputs: readonly string[] | undefined,
): string | undefined =>
  withholds?.outputs.some((o) => outputs?.includes(o))
    ? withholds.why
    : undefined

/** A tool as it is declared to the model. */
export type Tool = {
  name: string
  description: string
  /** Search for this tool on demand when the provider supports it. */
  deferred?: boolean
  /** its arguments, as JSON Schema: an object, with no `oneOf`, `anyOf` or
   * `allOf` at its root, which Claude's API and MCP refuse; a choice between
   * arguments is said in the description and checked when the tool runs */
  parameters: Record<string, unknown>
}

/** One request to a model. */
/** Output text only; never private reasoning or partial tool arguments.
 * Index identifies the final assistant item order in Reply.items. */
export type TextDelta = { index: number; id?: string; text: string }
export type ToolCall = Extract<Item, { kind: 'call' }>
export {
  comparable,
  comparePrefix,
  fingerprint,
  type KeptPrefix,
  keptPrefix,
  observePrefix,
  type Prefix,
  type PrefixAttempt,
  type PrefixComparison,
  sharedBlocks,
} from './prefix.ts'

export type Request = {
  /** Optional sink for body-free per-attempt evidence; adapters may fill usage on reply. */
  onPrefix?: (attempt: import('./prefix.ts').PrefixAttempt) => void
  /** The original request entity, stable across delivery recovery. */
  call?: string
  /** Durably guard submission before the paid POST. Presence disables replay. */
  onSubmit?: () => Promise<void>
  /** Persist the provider's first acknowledgement before consuming more output. */
  onAck?: (mark: Mark) => Promise<void>
  /** Durably checkpoint private output, including incomplete streamed media. */
  onReceipt?: (receipt: MediaReceipt) => Promise<void>
  /** A private receipt is already durable when this checkpoint runs. */
  onMedia?: (receipt: MediaReceipt) => Promise<void>
  /** The reply's first output reached us: a token of text, reasoning or a
   * tool call, or the whole reply from a request that does not stream. Called
   * once, so the time to it is the request's time to first token. */
  onFirst?: () => void
  /** Optional cancellation of this request, not of independent tool processes. */
  signal?: AbortSignal
  onText?: (delta: TextDelta) => void
  /** A complete tool call whose arguments have finished streaming. The same
   * call is included in the final reply. */
  onCall?: (call: ToolCall) => void
  model: string
  /** The host's catalogue entry when it resolves a family to a release. */
  listing?: Listed
  /** The directory of the account a provider that runs a local CLI signs it
   * in with (`account{home}`, {@link accountHome}); the CLI's own account in
   * the host's environment where absent. Other providers ignore it. */
  account?: string
  /** Explicit model-native inputs, such as lyrics or duration. A provider
   * supporting native inputs validates them; never inferred from prose. */
  input?: Record<string, unknown>
  /** Output modalities requested of a model that can generate media. */
  modalities?: Modality[]
  /** The outputs whoever asked may not have made: a model known to make one
   * is refused before it is asked. */
  withholds?: Withholds
  effort?: string
  /** Processing tier the caller requests when the provider offers it. */
  serviceTier?: 'fast'
  instructions?: string
  items: Item[]
  tools: Tool[]
  /** typed questions about the conversation, answered in
   * {@link Reply.answers} rather than in prose; a model that answers none
   * refuses the request with a {@link ModelError} coded `questions` */
  questions?: Questions
  /** the most tokens the reply may write; the provider's own limit where
   * absent */
  tokens?: number
  /** an anchor to continue from, in which case `items` holds only what
   * followed it: whatever the same model's {@link Model.anchor} returned for an
   * earlier reply. Opaque to the caller. A provider that no longer holds that
   * reply (it expired, or was never kept) refuses with a {@link ModelError}
   * coded {@link UNANCHORED}, and the caller asks again with the whole
   * conversation. */
  anchor?: string
  /** with an `anchor`, the tools by name the conversation it continues
   * already declares: what the anchor's own request was sent. A provider
   * that keeps declarations in the conversation declares only the others, so
   * a tool loaded mid-conversation leaves the cached prefix whole. Unknown
   * where absent. */
  held?: string[]
  /** with an `anchor`, the tokens the conversation it continues holds as its
   * provider counted them: the anchor's own request's input and its reply's
   * output. What the request adds is bounded on this side, so its whole
   * input is bounded without asking the provider to count it
   * ({@link requestBound}). Unknown where absent. */
  history?: number
  /** the conversation this request continues, the same for each of its
   * requests, so a provider that keys its prompt cache by conversation finds
   * the prefix the last one cached */
  conversation?: string
  /** for a fork, the conversation it came from, the first of them where that
   * was a fork too: a provider that finds its cache by conversation finds the
   * prefix they share under this one */
  forkedFrom?: string
  /** the only sites the provider's own web tools may read, by hostname (a
   * name under one included), with no search; where absent, the web they
   * offer is the provider's whole web */
  sites?: string[]
  /** Whether this request may use provider-hosted web tools. */
  web?: false
  /** how long, in seconds, the request asks its provider to keep the prefix
   * it caches; a provider offers a few lifetimes and keeps the longest one
   * not over this, or its default where none fits or this is absent */
  cacheRetention?: number
  /** The leading characters of instructions shared by this application's
   * requests, its cache key, and their independent retention preference. */
  cachePrefix?: {
    length: number
    key: string
    retention: number
    /** Tool declarations shared by all requests using this prefix. */
    tools?: string[]
  }
  /** Context supplied for this request only, after the transcript. */
  turnContext?: Item[]
  /** how long, in seconds, the reply's stream may go without progress (the
   * connection, its first byte, any gap after) before the request fails as
   * `stalled`; `@yaks/model/stall` `STALL_TIMEOUT` where absent, 0 for no
   * limit. Its provider's row may name its own (`provider{stall_timeout}`). */
  stallTimeout?: number
}

/** One typed question, in Jev's terms: a `noul` is answered with the
 * probability that it holds, a `choice` with one of its criteria's names, and
 * a `score` with a number along its criteria, which are ordered. */
export type Question = {
  type: 'noul' | 'choice' | 'score'
  instructions: unknown
  /** a noul's `{true, false}`, a choice's options by name, a score's ordered
   * list */
  criteria?: unknown
}

/** The questions a request asks, by name. */
export type Questions = Record<string, Question>

/** A model's answer to one question: whichever of `noul`, `choice` and
 * `score` its type calls for, how sure it is, and each option's probability. */
export type Answer = {
  type?: Question['type']
  noul?: number
  choice?: string
  score?: number
  confidence?: number
  probabilities?: Record<string, number>
}

/** One use a model made of its provider's own web tools while writing a reply:
 * the tool, the address or query it asked, and what came back, where the
 * provider says. It is no {@link ToolCall}: nobody owes it an answer. A
 * provider's search of the request's own tools is one too, marked `own`: what
 * it read is the harness's, not a stranger's words. */
export type WebRead = {
  tool: string
  asked: string
  got?: string
  own?: true
}

/** One reply: the provider's id, the model that served it, and the items it
 * produced. */
export type Reply = {
  id: string
  model: string
  items: Item[]
  /** what the model said of its reasoning before these items, as its
   * provider returns it (a summary, or its thinking): for a person to read,
   * never sent back to a model */
  thought?: string
  /** what the provider's own tools read while the model wrote the reply,
   * which a caller keeps so a later request can read it again */
  web?: WebRead[]
  /** the answer to each of the request's questions, by the question's name */
  answers?: Record<string, Answer>
  usage?: Usage
  /** Where the adapter uses a persistent connection for this reply. */
  transport?: 'websocket'
  /** Processing tier the provider used, where it reports one. */
  serviceTier?: 'standard' | 'fast'
  /** Effective cached-prefix expiry, not response/credential retention. Adapters
   * supply explicit expiry; the resolver applies documented retention. Null
   * means the provider sent an invalid value; it must not gain a fallback. */
  cacheExpiresAt?: string | null
  /** the dollars the provider reported this request cost, where it reports
   * them; a caller weighs `usage` at the model's {@link Price} otherwise */
  cost?: number
  /** False for an adapter-measured tariff; provider-reported by default. */
  costReported?: boolean
  artifacts?: (Artifact & { call: string; revised_prompt?: string })[]
  /** The reply stopped at its output token limit (`Request.tokens`): what it
   * was writing last is unfinished, a tool call's arguments included. */
  cut?: boolean
  /** the plan limits the provider answered with, where it meters a plan */
  limits?: Limit[]
}

/** The components a provider writes on the entry that records a reply. */
export type Mark = Record<string, Record<string, unknown>>

/**
 * A model: one request in, one reply out. A provider that stores something
 * about a reply does so through three optional members, so that the
 * conversation never has to know that provider's components: `mark` returns
 * what to write on the entry recording the reply, `anchor` reads an anchor back
 * off such an entry's components (or returns nothing, in which case the caller
 * replays the conversation), and `vocab` declares the components `mark` writes.
 * A plain function is a model that stores nothing.
 */
export type Model = ((req: Request) => Promise<Reply>) & {
  /** A separate transport that authenticates only to the named subscription
   * plan, using the exact account directory on the request. */
  subscription?: { plan: 'claude' | 'codex'; model: Model }
  /** Open an idle provider connection without asking for a generation. */
  warm?: (name: string) => Promise<void>
  /** Download/store a saved recording only; never calls generation. */
  recover?: (call: string) => Promise<Reply>
  /** A saved complete answer, with any original accounting finished; never generation. */
  result?: (
    call: string,
    signal?: AbortSignal,
  ) => Promise<import('./results.ts').ModelResult | undefined>
  /** Retrieve the original generation using its durable acknowledgement. */
  retrieve?: (mark: Mark, signal?: AbortSignal) => Promise<Reply | undefined>
  list?: () => Promise<Listed[]>
  /** The input tokens its provider counts a request at, anchored history and
   * framing included: what it will bill as that request's input. A meter
   * holds this in place of a bound it works out (./afford.ts). */
  count?: (req: Request) => Promise<number>
  info?: (name: string) => Promise<Listed | undefined>
  mark?: (reply: Reply, cache?: CacheContext) => Mark
  anchor?: (comps: Record<string, unknown>) => string | undefined
  vocab?: VocabDoc
  /** Takes a later output of a tool call it already has one for. Without it,
   * a call that finishes after its first output is told as user text. */
  lateResults?: true
  /** Searches its whole offered catalog without changing the tool prefix. */
  toolSearch?: true
  /** The media types it reads as they are, beside text, each with the most
   * raw bytes of one file it takes, or Infinity for no published byte cap.
   * A function selects the requested model's capabilities. Request-wide limits
   * still apply. Without it, a file is read as its text. */
  reads?:
    | Record<string, number>
    | ((
      name: string,
    ) => Record<string, number> | Promise<Record<string, number>>)
  /** Whether a file it is shown as it is (`reads`) is converted again on
   * every request of the conversation after it: on OpenAI's Responses API a
   * Word file held each later request's first output 3.5 s longer, a
   * three-page PDF 2 s. A caller that can read a document's text itself
   * sends that text instead, read once and cached with the rest. */
  converts?: true
  /** What a request priced by the call rather than by its tokens (a track of
   * music) would cost within `remaining` dollars, null where it would not
   * fit; undefined for a request its tokens price. */
  quote?: (req: Request, remaining: number) => Affordable | null | undefined
  /** The most its provider-run tools (a hosted web search or page fetch) add
   * to one request, which a meter reserves beside the request's own bound. */
  hosted?: Hosted
}

/** Native file inputs for the selected model, including a provider's lazy lookup. */
export let modelReads = async (
  model: Model,
  name: string,
): Promise<Record<string, number>> =>
  typeof model.reads == 'function' ? await model.reads(name) : model.reads ?? {}

/** What a model's provider-run tools may add to one request: at most
 * `searches` web searches, billed at {@link Price} `web_search`, and `input`
 * tokens of what they read fed back as input. The provider enforces both. */
export type Hosted = { searches: number; input: number }

/** What a provider answered a failed request with, as it arrived: the body of
 * an error status, or the event that ended its stream, and the headers that
 * speak of its limits. Stored as `response{body, headers}` beside the line
 * recording the failure. */
export type Answered = {
  body?: string
  headers?: Record<string, string>
}

/** How a failure that may pass is asked again ({@link ModelError.retry}). */
export type Retry = {
  after?: number
  defer?: boolean
  resume_on?: string
  continues?: boolean
}

/** A failure the caller expects: `code` is the provider's own error code when
 * it gave one, otherwise a name for the kind of failure. */
export class ModelError extends Error {
  code: string
  /** The failure may pass: the caller can ask again, no sooner than `after`
   * milliseconds where the provider said how long to wait. With `defer`, it
   * is no failure but a wait for something outside: asked again as the same
   * attempt, however long that takes (@yaks/effects spends no try on it).
   * With `continues`, it may be asked again even after part of its answer was
   * shown: what cut it off left nothing running at the provider, so the next
   * request goes on from the part kept. */
  retry?: Retry
  /** The failure never passes: asking again answers the same until someone
   * corrects what was asked or where (a model with no published price, a
   * store nothing binds to a space that pays), so a caller that retries on
   * its own stops at once. Made by passing `false` as `retry`. */
  permanent?: true
  /** what the provider sent, where it sent anything */
  response?: Answered
  /** the plan limits the provider answered with, where it meters a plan */
  limits?: Limit[]
  /** what the provider said the request used before it failed, where it
   * said: a meter settles the request's hold at it */
  usage?: Usage
  /** the host's observer heard of each failed attempt (@yaks/outside
   * `original`), so a reporter that meets this counts it again nowhere */
  counted?: boolean
  constructor(
    code: string,
    message = code,
    retry?: Retry | false,
    response?: Answered,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'ModelError'
    this.code = code
    if (retry === false) this.permanent = true
    else this.retry = retry
    this.response = response
  }
}

/**
 * What a person sees a model called: its row's `label` ("Sonnet 5.5"), else
 * the label the list gives its name ({@link listLabel}), as a row that has
 * none takes it when next asked; never its id. A model neither labels, or one
 * with no row, is called by its name or its id, and `missing` hears an error
 * to report, so the row gets one.
 *
 * ```ts
 * import { labelOf } from '@yaks/model'
 * import { equal } from '@yaks/testing'
 *
 * let heard: string[] = []
 * let missing = (e: Error) => heard.push(e.message)
 * equal(labelOf({ name: 'gpt-6.2-sol', label: 'Sol' }, missing), 'Sol')
 * equal(labelOf({ name: 'claude-sonnet-5-5' }, missing), 'Sonnet 5.5')
 * equal(labelOf({ name: 'glm-5.3' }, missing), 'glm-5.3')
 * equal(labelOf(undefined, missing, 'O-9'), 'O-9')
 * equal(heard, ['model glm-5.3 has no label', 'model O-9 has no row'])
 * ```
 */
export let labelOf = (
  model: { name?: unknown; label?: unknown } | null | undefined,
  missing?: (error: Error) => void,
  id?: string,
): string => {
  if (model?.label) return String(model.label)
  let name = String(model?.name ?? id ?? '')
  let listed = model?.name ? listLabel(name) : undefined
  if (listed) return listed
  if (name) {
    missing?.(new Error(`model ${name} has no ${model ? 'label' : 'row'}`))
  }
  return name
}

/** What a provider says about one of its models, in graph vocabulary. */
export type Listed = {
  name: string
  label?: string
  context?: number
  output?: number
  modalities?: string[]
  /** how capable it is (`model.grade`), where its provider says */
  grade?: Grade
  price?: Price
}

/** A requested name exists before dispatch, but is not offered until answered.
 * A model with no price, met for the first time or held since before the
 * table knew it, is weighed at its list price ({@link listPrice}) unless the
 * batch prices it; a price on a stored row stands. A model with no label
 * takes its list label ({@link listLabel}) the same way. A provider a `using`
 * names that no row holds is a row of that name from then on: the host lent it
 * is the one that answers it. */
export let requesting: Hook = (bundles, tx) => {
  let names = new Map<string, string>()
  let providers = new Map<string, string>()
  // A name where an eid goes: `using.model` or `using.provider` naming a row
  // by what it is called rather than by its id.
  let called = (v: unknown): v is string =>
    typeof v == 'string' && !minted(v) && !v.startsWith('$')
  let out: Bundle[] = bundles.map((b) => {
    let using = b.using as Comp | undefined
    let { model: name, provider: from } = using ?? {}
    if (!called(name) && !called(from)) return b
    let named = { ...using }
    if (called(name)) {
      named.model = identityEid(MODEL, [name])
      names.set(named.model as string, name)
    }
    if (called(from)) {
      named.provider = identityEid(PROVIDER, [from])
      providers.set(named.provider as string, from)
    }
    return { ...b, using: named }
  })
  // a row the batch writes itself is priced, never stubbed over
  let written = new Map<Eid, Eid>()
  let writingProvider = new Map<Eid, Eid>()
  for (let b of out) {
    let name = (b.model as Comp | undefined)?.name
    let provider = (b.provider as Comp | undefined)?.name
    if (typeof name == 'string' && b.pending !== null) {
      let eid = identityEid(MODEL, [name])
      names.set(eid, name)
      written.set(eid, b.entity.eid)
    }
    if (typeof provider == 'string') {
      writingProvider.set(identityEid(PROVIDER, [provider]), b.entity.eid)
    }
  }
  // by name: a batch's new row is still an alias here, minted after
  let rowOf = (b: Bundle) =>
    identityEid(MODEL, [String((b.model as Comp | undefined)?.name)])
  let priced = new Set(out.filter((b) => b.price).map(rowOf))
  let labeled = new Set(
    out.filter((b) => (b.model as Comp | undefined)?.label).map(rowOf),
  )
  return after(
    tx.get([
      ...[...names.values()].flatMap((name) => modelIds(MODEL, name)),
      ...[...providers.values()].flatMap((name) => modelIds(PROVIDER, name)),
    ], [
      MODEL,
      PROVIDER,
      'pending',
      'price',
    ]),
    (rows) => {
      let held = new Map(rows.map((b) => [b.entity.eid, b]))
      let at = new Map<Eid, Eid>()
      let take = (comp: string, name: string, eid: Eid, said?: Eid) => {
        let row = namedRow(held, comp, name)
        let chosen = row?.entity.eid ?? said
        if (chosen && chosen != eid) at.set(eid, chosen)
        return row
      }
      let added = [
        ...[...providers].flatMap(([eid, name]): Bundle[] =>
          take(PROVIDER, name, eid, writingProvider.get(eid)) ||
            writingProvider.has(eid)
            ? []
            : [{ entity: { eid }, [PROVIDER]: { name } }]
        ),
        ...[...names].flatMap(([eid, name]): Bundle[] => {
          let row = take(MODEL, name, eid, written.get(eid))
          let target = { eid: at.get(eid) ?? eid }
          let price = !priced.has(eid) && !row?.price && listPrice(name)
          let label = !labeled.has(eid) &&
            !(row?.[MODEL] as Comp | undefined)?.label && listLabel(name)
          if (row?.model || written.has(eid)) {
            return price || label
              ? [{
                entity: target,
                ...price ? { price } : {},
                ...label ? { [MODEL]: { name, label } } : {},
              }]
              : []
          }
          return [{
            entity: target,
            model: { name, offered: false, ...label ? { label } : {} },
            pending: {},
            ...price ? { price } : {},
          }]
        }),
      ]
      let usingRow = (b: Bundle): Bundle => {
        let using = b.using as Comp | undefined
        let model = at.get(String(using?.model))
        let provider = at.get(String(using?.provider))
        return model || provider
          ? {
            ...b,
            using: {
              ...using,
              ...model && { model },
              ...provider && { provider },
            },
          }
          : b
      }
      return [...out.map(usingRow), ...added]
    },
  )
}

/** A provider's answer confirms a requested model; old asks keep their row. */
export let confirmed = (
  provider: string,
  name: string,
  listing?: Listed,
): Bundle[] => {
  let eid = identityEid(MODEL, [name])
  let { price, ...model } = listing ?? { name }
  return [{
    entity: { eid },
    model: { ...model, name, offered: true },
    pending: null,
    ...price ? { price } : {},
  }, {
    entity: { eid: edgeEid(provider, 'serves', eid) },
    edge: { from: provider, to: eid },
    serves: { name },
  }]
}

/** Reported dollars win; otherwise usage is weighed at the model row's price. */
export let billed = (
  reply: Reply,
  price?: Price,
): { dollars: number; reported: boolean } | undefined =>
  reply.cost != null
    ? { dollars: reply.cost, reported: reply.costReported ?? true }
    : price && reply.usage
    ? { dollars: weigh(price, reply.usage), reported: false }
    : undefined
