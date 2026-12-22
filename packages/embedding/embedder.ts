// What turns text into a vector, and how a stored vector records which text and
// which model it came from.
//
// An `Embedder` is injected — a local model, a hosted API, whatever an
// application already pays for — because this package has an opinion about
// storing and searching vectors and none at all about producing them. It names
// its model beside the function: two vectors are only comparable within one
// model's space, so the name is stored on every row, filters every search, and
// is part of the content hash that decides what needs re-embedding.
//
// {@link hashEmbedder} is the one embedder shipped here: no model, no network,
// the same answer every time. It is what the tests use and what a new
// application can develop against before choosing a model.

import { type Clock, hedge, system } from '@yaks/fp'
import { unit } from './vector.ts'

/**
 * Text in, vector out — plus the name of the space the vectors live in. A model
 * change is a `model` change: the stored hash covers it, so the sweep re-embeds
 * the corpus and a search never mixes two spaces.
 */
export type Embedder<Input = string> = {
  /** names the vector space; changing it invalidates every stored vector */
  model: string
  /** the vector for a piece of text; may be async (a hosted model). Calls
   * made together may be answered together (./remote.ts batches them). */
  embed: (input: Input) => Float32Array | Promise<Float32Array>
}

/** How long a shared query vector is waited on before it is asked for again. */
export let HEDGE = 1000

/** Share one query vector across searches in the same operation. Separate
 * vector spaces and other texts still go to their own embedders. Someone is
 * waiting on this vector, so one still unanswered after {@link HEDGE} is asked
 * for again beside the first, and the first answer wins: one that usually
 * comes in under half a second once took 13 s, whether its call stalled or
 * was failing and being sent again, and every search sharing it waited. */
export let sharingText = (
  text: string,
  clock: Clock = system,
): (embedder: Embedder) => Embedder => {
  let asked = new Map<string, Promise<Float32Array>>()
  return (embedder: Embedder): Embedder => ({
    ...embedder,
    embed: (input) => {
      if (input !== text) return embedder.embed(input)
      let held = asked.get(embedder.model)
      if (!held) {
        held = hedge(async () => await embedder.embed(input), HEDGE, clock)
        asked.set(embedder.model, held)
      }
      return held
    },
  })
}

/**
 * What an embedder throws for a text it will not take, as distinct from an
 * embedder that cannot be reached: the sweep drops a refused text and carries
 * on, and stops at anything else, keeping the rest owed.
 */
export class Refused extends Error {}

/**
 * What an embedder throws when its provider answered but will not embed for
 * this host until a ceiling it set lifts, such as a monthly budget that is
 * spent. Nothing failed: the texts stay owed, asking again sooner changes
 * nothing, and the drain after the ceiling lifts embeds them (./outage.ts).
 */
export class Withheld extends Error {
  override name = 'Withheld'
  /** When the ceiling can next lift, in milliseconds since the epoch. */
  readonly until?: number
  constructor(message?: string, options?: ErrorOptions & { until?: number }) {
    super(message, options)
    this.until = options?.until
  }
}

/**
 * What an embedder throws when its provider failed every time it was asked
 * (./remote.ts `retrying`). One provider out is one failure, however many
 * texts it was asked for or in which words it failed, so the message names
 * only the provider: what varies rides `context` (the model, how many texts,
 * how many tries), and the provider's last failure is the `cause`.
 */
export class Unanswered extends Error {
  override name = 'Unanswered'
  context: { model: string; texts: string; tries: string }
  constructor(
    provider: string,
    context: Unanswered['context'],
    cause: unknown,
  ) {
    super(`@yaks/embedding: ${provider} did not answer`, { cause })
    this.context = context
  }
}

/**
 * Names the exact embedding a stored row holds: FNV-1a over the model and the
 * text. It is what lets the sweep skip what has not changed without keeping a
 * second copy of the prose.
 */
export let hash = (model: string, text: string): string =>
  fnv(`${model}\n${text}`).toString(36)

// FNV-1a, 32 bits. Small, fast, and stable across runtimes — which is all
// either caller needs: naming a stored embedding, and choosing a bucket.
let fnv = (s: string): number => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h = ((h ^ s.charCodeAt(i)) * 16777619) >>> 0
  }
  return h
}

// The words a text is made of, lowercased. Deliberately crude — letters and
// digits, nothing else — because the point is a stable, language-independent
// split, not a tokenizer.
let words = (text: string): string[] =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * A deterministic embedder with no model behind it: every word is hashed into
 * one of `dim` buckets and the counts are normalized. Instant, offline, and the
 * same answer on every machine, so tests and local development never reach the
 * network.
 *
 * What it captures is vocabulary overlap — two texts sharing words score high,
 * two texts sharing none score 0 — and nothing else. It has no sense of
 * meaning, so swap in an embedding model before promising anyone semantic
 * search; the rest of this package does not change when you do.
 */
export let hashEmbedder = (dim = 64): Embedder => ({
  model: `hash-${dim}`,
  embed: (text) => {
    let v = new Float32Array(dim)
    // Counts, never signed: two words sharing a bucket then make two texts look
    // more alike, which is the harmless direction to be wrong in. A signed
    // sketch cancels instead, and a cancelled word is one the embedder stops
    // being able to see at all.
    for (let w of words(text)) v[fnv(w) % dim] += 1
    return unit(v)
  },
})
