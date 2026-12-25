// An embedder over HTTP — the one transport shipped here, because a model worth
// using is almost always behind a URL.
//
// It holds no credential and reads no environment: the endpoint, the model and
// the token are arguments, which is what lets the same code run on a server
// (where the token arrives from the process), in a Worker (where it arrives on
// `env`), and in a test (where it is made up and the `fetch` is a stub).
//
// Two APIs, one declaration. Ollama answers `/api/embed` with
// `{embeddings: [[…]]}`, and an OpenAI-compatible server answers
// `/v1/embeddings` with `{data: [{embedding: […]}]}`; `api` names which, and
// nothing else here differs. Which server speaks which is the provider row's
// to say (./options.ts), not this file's.
//
// A failure — an error status, an unexpected body, a timeout — is first sent
// again after each pause of {@link retries}, since a provider's own failure (a
// 503, Workers AI's "3048: Unknown internal error") usually passes in seconds
// ({@link retrying}). One that outlasts them is thrown once as
// {@link Unanswered}, the model and the call in its context, because the sweep is what decides what an unreachable
// embedder means (it stops, and the corpus stays stale), and a vector
// invented here to avoid the error would be worse than no vector at all. A
// failure that says it never passes (@yaks/model `ModelError.permanent`: a
// model with no published price, a store nothing binds to a space that pays)
// is thrown at once as itself, since asking again answers the same, and the
// sweep reports it as the failure it is. A status saying the input itself
// was refused throws {@link Refused}, which the sweep treats as one text it
// cannot embed rather than a model it cannot reach. A server may refuse a text
// past its model's context rather than truncate it, as Ollama does for some
// texts on a 512-token model, so a text refused alone is asked again as its
// opening half, down to {@link SHORTEST} characters.
//
// Calls made together are sent together. Both servers take an array of inputs,
// and a batch of 64 costs a local model about a seventh of the time per vector
// that 64 single requests do, so every `embed()` made together (the sweep makes
// a batch's calls at once, in one synchronous run) waits for the microtasks
// already queued and rides in one request — split by {@link parts} into
// requests no longer than a server takes. A microtask rather than a timer: a
// bare setTimeout(0) takes about 2 ms under Deno 2.9, and every search's one
// embedding waited on it.

import { type Clock, system } from '@yaks/fp'
import { ModelError } from '@yaks/model'
import { call, type Observe, original } from '@yaks/outside'
import { type Embedder, Refused, Unanswered, Withheld } from './embedder.ts'
import { unit } from './vector.ts'

/** The slice of `fetch` this file uses — the web one, and a Worker's. */
export type Fetch = (
  input: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
    signal?: AbortSignal
  },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>

/** The APIs spoken here: Ollama's own, and OpenAI-compatible. */
export type Api = 'ollama' | 'openai'

/** A hosted or local embedding endpoint: a provider, and the model asked of
 * it. */
export type Remote = {
  /** which API the server speaks: Ollama's own, or OpenAI-compatible */
  api: Api
  /** what the server calls the model, sent with every request */
  model: string
  /** the space the vectors live in (default {@link space} of the model): the
   * model's own name, whoever serves it, where the provider calls it
   * something else */
  space?: string
  /** the server's root, without a path (`https://ollama.example`) */
  base: string
  /** a bearer token; a server on your own network may need none */
  key?: string
  /** Matryoshka width: keep this many leading coordinates (see {@link cut}) */
  dim?: number
  /** how long to wait for one request (default 30s) */
  timeout?: number
  /** the fetch to call through (default: the global one) */
  fetch?: Fetch
  /** pauses before resending a failed call, in milliseconds */
  waits?: readonly number[]
  /** the clock those pauses are kept on (default the runtime's) */
  clock?: Clock
  /** hears how the server fares (@yaks/outside `call`) */
  observe?: Observe
} & Load

// Where each server takes an embedding request, and where it puts the answer.
let PATH = { ollama: '/api/embed', openai: '/v1/embeddings' }

// What each server is asked beside the model and the input. Ollama unloads a
// model idle for five minutes, and loading a 61 MB one back took 0.4 to 1 s,
// more than a prompt's recall waits in all, so it is asked to keep it.
let ASKED = { ollama: { keep_alive: -1 }, openai: {} }

/**
 * How much of a text is sent by default. A model embeds a bounded context, and
 * a server asked for more refuses the request rather than truncating it — which
 * would stop a sweep at the same long document on every pass. So a long text
 * is cut to its opening, which is what the model would have read of it anyway.
 * qwen3-embedding refuses somewhere past 35,000 characters of markdown.
 */
export let CHARS = 30_000

/** The most inputs one request carries by default. */
export let COUNT = 64

/** The most characters one request carries by default: a batch of long texts
 * is split before a server spends the whole timeout on it. */
export let LOAD = 128_000

/** The shortest text asked again after a refusal: one refused at this
 * length is refused for more than its length. */
export let SHORTEST = 256

/** The pauses before a call that failed on the provider's side is sent again,
 * one per resend: about eight seconds in all, which a passing failure rarely
 * outlasts. */
export const retries: { readonly waits: readonly number[] } = Object.freeze({
  waits: Object.freeze([500, 2_000, 6_000]),
})

// The statuses that mean the input was refused, not the request: malformed,
// too large, or unprocessable.
let REFUSED = [400, 413, 422]

let vectorsOf = (api: Api, body: unknown): number[][] | undefined => {
  let said = body as {
    embeddings?: number[][]
    data?: { embedding?: number[]; index?: number }[]
  }
  return api == 'ollama' ? said.embeddings : said.data
    ?.toSorted((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((d) => d.embedding ?? [])
}

/**
 * Texts split into runs of at most `count` of them and `load` characters,
 * in order. A text longer than `load` rides alone.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(parts(['ab', 'cd', 'e', 'fghij'], 2, 4), [['ab', 'cd'], ['e'], ['fghij']])
 * ```
 */
export let parts = (
  texts: string[],
  count: number,
  load: number,
  measure: (text: string) => number = (text) => text.length,
): string[][] => {
  let runs: string[][] = []
  let size = Infinity
  for (let t of texts) {
    let weight = measure(t)
    let run = runs.at(-1)
    if (!run || run.length >= count || size + weight > load) {
      runs.push([t])
      size = weight
    } else {
      run.push(t)
      size += weight
    }
  }
  return runs
}

/**
 * Matryoshka truncation: an MRL-trained model's leading coordinates are
 * themselves a valid smaller embedding, so a corpus is kept at one width
 * without a second model — and renormalized, so a cosine stays a cosine.
 * A model that answers narrower than asked is a misconfiguration, not a
 * vector to pad.
 */
export let cut = (v: Float32Array, dim: number): Float32Array => {
  if (v.length < dim) {
    throw new Error(
      `@yaks/embedding: the model answered ${v.length} dimensions, fewer than the ${dim} asked for`,
    )
  }
  return unit(v.slice(0, dim))
}

/** The space an embedder's vectors live in: the model, and its width when
 * {@link cut}, since two widths of one model are two spaces. */
export let space = (said: { model: string; dim?: number }): string =>
  said.dim ? `${said.model}#${said.dim}` : said.model

/** How many texts ride one request, and how much of each is sent. */
export type Load = {
  /** the most characters sent for one vector (default {@link CHARS}) */
  chars?: number
  /** the most inputs one request carries (default {@link COUNT}) */
  count?: number
  /** the most characters one request carries (default {@link LOAD}) */
  load?: number
  /** measure of one input in the request, in the same units as `load` */
  measure?: (text: string) => number
}

/**
 * A provider's answer as vectors, one per input and in order, each cut to
 * `dim` where one is asked for. An answer short of a vector is a provider
 * that did not do what it says, and throws.
 */
export let answered = (
  who: string,
  input: string[],
  got: number[][] | undefined,
  dim?: number,
): Float32Array[] => {
  if (got?.length != input.length || got.some((v) => !v?.length)) {
    throw new Error(
      `@yaks/embedding: ${who} answered no vector for ${input.length} ` +
        `input${input.length == 1 ? '' : 's'} — ${
          JSON.stringify(got).slice(0, 200)
        }`,
    )
  }
  return got.map((v) => {
    let vec = Float32Array.from(v)
    return dim ? cut(vec, dim) : vec
  })
}

/** An {@link Embedder} whose every answer comes later: one that asks a
 * provider, so a caller may treat each `embed()` as a promise. */
export type Batched = Omit<Embedder, 'embed'> & {
  embed: (text: string) => Promise<Float32Array>
}

/**
 * An {@link Embedder} over a provider that answers many texts at once. Every
 * `embed()` made together, before the microtasks already queued have run,
 * rides one call of `ask`, split by {@link parts} into calls no larger than
 * `load` allows. A refused batch is retried one text at a time, so each
 * caller gets its own vector or refusal. `ask` answers a vector per text,
 * in order ({@link answered}).
 */
export let batched = (
  model: string,
  ask: Ask,
  load: Load = {},
): Batched => {
  type Wait = {
    text: string
    ok: (v: Float32Array) => void
    no: (e: unknown) => void
  }
  let waiting: Wait[] = []
  // Send what was asked for together, a run at a time.
  let flush = async (): Promise<void> => {
    let all = waiting
    waiting = []
    let at = 0
    for (
      let run of parts(
        all.map((w) => w.text),
        load.count ?? COUNT,
        load.load ?? LOAD,
        load.measure,
      )
    ) {
      let start = at
      let mine = all.slice(start, at += run.length)
      try {
        let got = await ask(run)
        mine.forEach((w, i) => w.ok(got[i]))
      } catch (error) {
        // The ceiling applies to every input, not just this request.
        if (error instanceof Withheld) {
          for (let w of all.slice(start)) w.no(error)
          return
        }
        // A refused batch reveals neither which text failed nor whether
        // their combined size failed. Isolate each answer for every reader.
        if (error instanceof Refused && mine.length > 1) {
          for (let [i, w] of mine.entries()) {
            try {
              w.ok((await ask([w.text]))[0])
            } catch (failure) {
              if (failure instanceof Withheld) {
                for (let left of all.slice(start + i)) left.no(failure)
                return
              }
              w.no(failure)
            }
          }
        } else {
          for (let w of mine) w.no(error)
        }
      }
    }
  }
  return {
    model,
    embed: (text) =>
      new Promise((ok, no) => {
        if (!waiting.length) queueMicrotask(flush)
        waiting.push({ text: text.slice(0, load.chars ?? CHARS), ok, no })
      }),
  }
}

/** What asks a provider: texts in, a vector each out, in order. */
export type Ask = (input: string[]) => Promise<Float32Array[]>

/**
 * `ask`, sent again after each of `waits` (default {@link retries}) on
 * `clock` while it fails in a way that may pass: not {@link Refused}, since a
 * refused input is refused every time, nor `Withheld`, nor a `ModelError`
 * that is `permanent`, each thrown at once as itself. A failure that outlasts
 * them throws once, as {@link Unanswered}. `observe` hears of each failure.
 *
 * ```ts
 * import { assertEquals, assertRejects } from '@std/assert'
 * import { Unanswered } from './embedder.ts'
 * let sent = 0
 * let flaky = retrying('workers-ai', '@cf/m', () =>
 *   ++sent < 3 ? Promise.reject(Error('3048: Unknown internal error'))
 *     : Promise.resolve([new Float32Array([1])]), [0, 0])
 * assertEquals([[...(await flaky(['x']))[0]], sent], [[1], 3])
 * let down = retrying('workers-ai', '@cf/m', () =>
 *   Promise.reject(Error('4009: An internal server error occured.')), [0])
 * let error = await assertRejects(() => down(['x', 'y']), Unanswered,
 *   '@yaks/embedding: workers-ai did not answer')
 * assertEquals((error as Unanswered).context,
 *   { model: '@cf/m', texts: '2', tries: '2' })
 * ```
 */
export let retrying = (
  provider: string,
  model: string,
  ask: Ask,
  waits: readonly number[] = retries.waits,
  clock: Clock = system,
  observe?: Observe,
): Ask =>
async (input) => {
  let tries = 0
  try {
    return await call(
      {
        service: provider,
        name: 'embed',
        scope: model,
        replay: { kind: 'read' },
        attempts: waits.length + 1,
        transient: ({ error }) => passes(error),
        retryDelay: (_, sent) => waits[sent - 1],
      },
      () => (tries++, ask(input)),
      { clock, observe },
    )
  } catch (failed) {
    let error = original(failed)
    if (!passes(error)) throw error
    let texts = String(input.length)
    throw new Unanswered(
      provider,
      { model, texts, tries: String(tries) },
      error,
    )
  }
}

// Whether asking again may be answered.
let passes = (error: unknown) =>
  !(error instanceof Refused || error instanceof Withheld ||
    error instanceof ModelError && error.permanent)

/** `ask`, where one text asked alone and {@link Refused} is asked again as
 * its opening half, up to `retries` times and down to `shortest`: a
 * model that will not take a whole text still embeds what it can read of it. */
export let halving = (
  ask: Ask,
  { retries = Infinity, shortest = SHORTEST } = {},
): Ask => {
  let fit = async (input: string[], left: number): Promise<Float32Array[]> => {
    try {
      return await ask(input)
    } catch (error) {
      let [text] = input
      if (
        !(error instanceof Refused) || input.length > 1 ||
        !left || text.length <= shortest
      ) throw error
      let half = text.length >> 1
      if (/[\uDC00-\uDFFF]/.test(text[half])) half--
      if (!half) throw error
      return fit([text.slice(0, half)], left - 1)
    }
  }
  return (input) => fit(input, retries)
}

/** An {@link Embedder} that asks a server for every vector, batching the
 * calls made together. */
export let remote = (said: Remote): Batched => {
  let root = said.base.trim().replace(/\/+$/, '')
  let go: Fetch = said.fetch ?? (fetch as unknown as Fetch)
  // One request: texts in, a vector each out, in order.
  let ask: Ask = async (input) => {
    let headers: Record<string, string> = {
      'content-type': 'application/json',
    }
    if (said.key) headers.authorization = `Bearer ${said.key}`
    let res = await go(`${root}${PATH[said.api]}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: said.model, input, ...ASKED[said.api] }),
      signal: AbortSignal.timeout(said.timeout ?? 30_000),
    })
    let raw = await res.text()
    if (!res.ok) {
      let Fault = REFUSED.includes(res.status) ? Refused : Error
      throw new Fault(
        `@yaks/embedding: ${said.api} answered ${res.status} — ${
          raw.slice(0, 200)
        }`,
      )
    }
    return answered(
      said.api,
      input,
      vectorsOf(said.api, JSON.parse(raw)),
      said.dim,
    )
  }
  return batched(
    said.space ?? space(said),
    halving(
      retrying(said.api, said.model, ask, said.waits, said.clock, said.observe),
    ),
    said,
  )
}
