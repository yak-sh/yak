// The component declarations and their price/usage helpers: the module a
// server or browser page imports at `@yaks/model/vocab`. It reaches no storage,
// no SQL and no provider runtime.
//
// What a reply carries is declared elsewhere: `tool` belongs to @yaks/tools and
// `artifact` to @yaks/blob. An application that wants them composes those
// packages in — that is what a plugin list is for. Declaring them here as well
// would declare one component in two places, which `loadVocab` rejects.

import type { VocabDoc } from '@yaks/vocab'
import type { Paid } from './attribute.ts'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** The `provider` and `model` components, to load beside your own. */
export let modelDoc: VocabDoc = doc

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [modelDoc]

export let PROVIDER = 'provider'
export let MODEL = 'model'
export let USAGE = 'usage'
export let PRICE = 'price'
export let COST = 'cost'
export let RATE_LIMIT = 'rate_limit'

/** Counts for one request. Cached input and reasoning output are subsets,
 * not additional tokens. Missing counts are unknown. */
export type Usage = {
  input_tokens?: number
  output_tokens?: number
  total_tokens?: number
  cached_tokens?: number
  cache_write_tokens?: number
  cache_write_1h_tokens?: number
  cache_write_12h_tokens?: number
  reasoning_tokens?: number
  /** web searches a provider ran for the request, each billed at
   * {@link Price} `web_search` */
  web_searches?: number
  /** what the context held as the request ended, where its counts sum several
   * messages (read it through {@link contextTokens}) */
  context_tokens?: number
}

/** The prompt a long-context price is judged by: one message's, never the sum
 * of several. */
/// promptTokens({ input_tokens: 205, context_tokens: 109 }) -> 109
/// promptTokens({ input_tokens: 100, output_tokens: 5 }) -> 100
export let promptTokens = (n: Usage): number =>
  Math.min(n.input_tokens ?? 0, n.context_tokens ?? Infinity)

/** How full a request left its model's context: what its last message read
 * plus what it wrote. The other counts are what the request cost, so a step of
 * several messages, each reading the whole prompt again, sums them and says
 * its context apart. */
/// contextTokens({ input_tokens: 100, output_tokens: 5 }) -> 105
/// contextTokens({ input_tokens: 205, output_tokens: 9, context_tokens: 109 }) -> 109
/// contextTokens({ output_tokens: 5 }) -> undefined
export let contextTokens = (n?: Usage): number | undefined =>
  n?.context_tokens ??
    (n?.input_tokens == null
      ? undefined
      : n.input_tokens + (n.output_tokens ?? 0))

/** What a model costs, in dollars per million tokens: the `price` component
 * on its row. `cached` is the price of an input token the provider read from
 * its cache, where it has one; `cache_write` of one it wrote there, and
 * `cache_write_1h` of one written to be kept an hour. `web_search` is dollars
 * per web search its provider runs for a request. `video_second` is dollars
 * per second of video a video model generates, with its audio, at its default
 * resolution. `long` is the token prices of a request whose input, cache reads
 * and writes included, is over `long.above` tokens, where the provider bills
 * such a prompt at other rates; a rate it leaves out is the base one. */
export type Price = {
  input: number
  output: number
  image_input?: number
  image_output?: number
  cached?: number
  cache_write?: number
  cache_write_1h?: number
  cache_write_12h?: number
  web_search?: number
  video_second?: number
  long?: Long
}

/** The token prices of a request whose whole input is over `above` tokens. */
export type Long =
  & { above: number }
  & Partial<
    Pick<
      Price,
      | 'input'
      | 'output'
      | 'cached'
      | 'cache_write'
      | 'cache_write_1h'
      | 'cache_write_12h'
    >
  >

/**
 * The price a request of `input` tokens, cache reads and writes included, is
 * billed at: its `long` rates over their threshold, else its own.
 *
 * ```ts
 * import { tier } from '@yaks/model'
 * import { equal } from '@yaks/testing'
 *
 * let haiku = { input: 0.1, output: 0.5, long: { above: 100_000, input: 0.5 } }
 * equal(tier(haiku, 100_000).input, 0.1)
 * equal(tier(haiku, 100_001), { input: 0.5, output: 0.5 })
 * ```
 */
export let tier = (price: Price, input: number): Price => {
  let { long, ...base } = price
  if (!long || !(input > long.above)) return price
  let { above: _, ...rates } = long
  return { ...base, ...rates }
}

/**
 * What a request cost, in dollars, weighed at its model's price: its cached
 * input at the cached price, what it wrote to the cache at the write price
 * (an hour's writes at theirs), the rest of its input and all of its output at
 * theirs, and each web search its provider ran at the search price.
 *
 * ```ts
 * import { assertAlmostEquals } from '@std/assert'
 * import { weigh } from '@yaks/model'
 *
 * let flash = { input: 0.15, cached: 0.03, output: 0.5 }
 * let cost = weigh(flash, {
 *   input_tokens: 2_000_000,
 *   cached_tokens: 1_000_000,
 *   output_tokens: 1_000_000,
 * })
 * assertAlmostEquals(cost, 0.15 + 0.03 + 0.5)
 *
 * let opus = { input: 4, cached: 0.2, cache_write: 5, cache_write_1h: 8, output: 20 }
 * assertAlmostEquals(weigh(opus, {
 *   input_tokens: 3_000_000,
 *   cached_tokens: 1_000_000,
 *   cache_write_tokens: 2_000_000,
 *   cache_write_1h_tokens: 1_000_000,
 * }), 0.2 + 5 + 8)
 *
 * let searched = { input: 2, output: 10, web_search: 0.01 }
 * assertAlmostEquals(weigh(searched, { web_searches: 3 }), 0.03)
 *
 * // A prompt over a long-context threshold is billed whole at its rates.
 * let haiku = { input: 0.1, output: 0.5, long: { above: 100_000, input: 0.5, output: 2.5 } }
 * assertAlmostEquals(weigh(haiku, { input_tokens: 100_000, output_tokens: 0 }), 0.01)
 * assertAlmostEquals(weigh(haiku, { input_tokens: 200_000, output_tokens: 1e6 }), 0.1 + 2.5)
 * ```
 */
export let weigh = (listed: Price, n: Usage): number => {
  let input = n.input_tokens ?? 0
  let price = tier(listed, promptTokens(n))
  let cached = Math.min(n.cached_tokens ?? 0, input)
  let written = Math.min(n.cache_write_tokens ?? 0, input - cached)
  return dollars(
    price,
    [cached, written, input - cached - written, n.output_tokens ?? 0],
    hourly(n),
    n.cache_write_tokens
      ? Math.min(1, (n.cache_write_12h_tokens ?? 0) / n.cache_write_tokens)
      : 0,
  ) + (n.web_searches ?? 0) * (price.web_search ?? 0)
}

/** The share of a request's cache writes kept an hour, 0 to 1. */
export let hourly = (n: Usage): number =>
  n.cache_write_tokens
    ? Math.min(1, (n.cache_write_1h_tokens ?? 0) / n.cache_write_tokens)
    : 0

/**
 * What tokens cost at a price, paid as `Paid` says (read from the cache,
 * written to it, fresh, generated), with `hour` of the writes kept an hour.
 *
 * ```ts
 * import { dollars } from '@yaks/model'
 * import { assertAlmostEquals } from '@std/assert'
 *
 * let opus = { input: 4, cached: 0.2, cache_write: 5, cache_write_1h: 8, output: 20 }
 * assertAlmostEquals(dollars(opus, [1e6, 1e6, 1e6, 1e6], 0.5), 0.2 + 6.5 + 4 + 20)
 * ```
 */
export let dollars = (
  price: Price,
  [read, write, fresh, output]: Paid,
  hour = 0,
  halfDay = 0,
): number => {
  let w = price.cache_write ?? price.input
  return (read * (price.cached ?? price.input) +
    write * (
        (1 - hour - halfDay) * w +
        hour * (price.cache_write_1h ?? w) +
        halfDay * (price.cache_write_12h ?? w)
      ) +
    fresh * price.input + output * price.output) / 1e6
}
