// A caller supplies an upper bound on every input token the provider may bill,
// including retained history and provider framing. Estimates are not bounds.
import type { Request } from './mod.ts'
import { type Price, promptTokens, tier, type Usage, weigh } from './vocab.ts'

export type Affordable = { tokens: number; dollars: number }

/** Tokens a provider may add around a prompt: role markers, a chat template's
 * own system text, tool framing. */
export let FRAMING = 1024

let media = new Set([
  'image',
  'document',
  'image_url',
  'input_image',
  'audio',
  'input_audio',
  'video',
])
let binary = (value: unknown) =>
  ArrayBuffer.isView(value) || value instanceof ArrayBuffer
let textual = (value: unknown): boolean =>
  value == null || typeof value != 'object' ||
  !binary(value) &&
    (Array.isArray(value) ? value.every(textual) : Object.entries(value).every(
      ([k, v]) =>
        !media.has(k) && !(k == 'kind' && media.has(String(v))) && textual(v),
    ))

/** The UTF-8 bytes of `value`'s compact JSON, its binary left out: a media
 * file's bytes are tokenized by its pixels or samples, and as JSON a
 * Uint8Array is written out key by key, about eleven characters a byte, so
 * a file of a few dozen megabytes would pass the longest string an engine
 * holds. */
let size = (value: unknown): number =>
  utf8(
    // A replacer is called for every value, so only a prompt with media pays
    // for one.
    (holdsBinary(value)
      ? JSON.stringify(value, (_, v) => binary(v) ? undefined : v)
      : JSON.stringify(value)) ?? '',
  )

let holdsBinary = (value: unknown): boolean =>
  value != null && typeof value == 'object' &&
  (binary(value) || Object.values(value).some(holdsBinary))

// The UTF-8 bytes of JSON text, counted without encoding a copy of it. JSON
// escapes a lone surrogate, so every surrogate here is half of a pair, whose
// four bytes are two a half.
let utf8 = (text: string): number => {
  let bytes = text.length
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i)
    if (c > 0x7f) bytes += c > 0x7ff && (c < 0xd800 || c > 0xdfff) ? 2 : 1
  }
  return bytes
}

/** An upper bound on the input tokens a text prompt and the tools it declares
 * can bill, never above the model's context window. A text token covers at
 * least one UTF-8 byte, so the compact JSON bounds the text; doubling it
 * covers a template that re-renders that JSON with spaces and indentation,
 * and FRAMING the markers around it. Media is tokenized by its pixels or
 * samples, not its bytes, so a prompt carrying any is bounded by the context
 * window alone. Only the prompt is searched for media: a tool is declared as
 * text, whatever its arguments are named. */
export let promptBound = (
  prompt: unknown,
  context: number,
  tools?: unknown,
  bytes?: number,
): number =>
  textual(prompt)
    ? Math.min(
      context,
      2 * (bytes ?? size(prompt) + size(tools)) + FRAMING,
    )
    : context

/** Bytes of compact JSON a text token covers on average, where
 * {@link promptBound} takes one byte a token to bound it. */
let BYTES = 4

type Prompt = Pick<Request, 'instructions' | 'questions' | 'input'> & {
  items: unknown[]
  turnContext?: unknown[]
}

let promptOf = (req: Prompt): unknown[] => [
  req.instructions,
  req.items,
  ...req.turnContext?.length ? [req.turnContext] : [],
  req.questions,
  req.input,
]

/** The bytes of text a request sends, its tools included and its media left
 * out: what {@link requestBound} and {@link likely} weigh it by. Measuring
 * serializes the whole request, so a caller asking both measures it once and
 * hands each the answer. */
export let requestBytes = (req: Prompt & Pick<Request, 'tools'>): number =>
  size(promptOf(req)) + size(req.tools)

/**
 * What a request that failed with nothing measured most likely cost, never
 * above `most`, its hold: the text it sent at the input tariff, its media's
 * bytes uncounted since the provider bills them by pixels or samples, its anchored
 * history uncounted since a cut request reads little of it, and the `output`
 * tokens it was seen writing at the output tariff. An estimate, not a bound:
 * it settles a hold the provider said nothing of, where the worst case would
 * charge a space for money never spent.
 *
 * ```ts
 * import { likely } from '@yaks/model'
 * import { equal } from '@yaks/testing'
 * let price = { input: 1, output: 10 }
 * // 1,003 tokens of text sent, about four bytes each
 * let req = { instructions: 'x'.repeat(3990), items: [], tools: [] }
 * equal(likely(req, price, 5), 0.001003)
 * equal(likely(req, price, 5, 100), 0.002003)
 * equal(likely(req, price, 0.0005), 0.0005)
 * ```
 */
export let likely = (
  req: Prompt & Pick<Request, 'tools'>,
  price: Price,
  most: number,
  output = 0,
  bytes: number = requestBytes(req),
): number => {
  let input = Math.ceil(bytes / BYTES)
  let at = tier(price, input)
  let dollars = upward((input * at.input + output * at.output) / 1e6)
  return Math.min(most, dollars)
}

/** A request's input bound. An anchor continues a conversation the provider
 * holds, whose earlier turns this side cannot measure: they weigh what the
 * provider counted them at (`history`), or the whole window where that is
 * unknown.
 *
 * ```ts
 * import { requestBound } from '@yaks/model'
 * import { equal } from '@yaks/testing'
 * let req = { instructions: 'x'.repeat(100), items: [], tools: [] }
 * let added = requestBound(req, 100_000)
 * equal(requestBound({ ...req, anchor: 'r' }, 100_000), 100_000)
 * equal(requestBound({ ...req, anchor: 'r', history: 300 }, 100_000), 300 + added)
 * equal(requestBound({ ...req, anchor: 'r', history: 99_999 }, 100_000), 100_000)
 * ```
 */
export let requestBound = (
  req: Prompt & Pick<Request, 'anchor' | 'history' | 'tools'>,
  context: number,
  bytes?: number,
): number => {
  let added = promptBound(promptOf(req), context, req.tools, bytes)
  if (!req.anchor) return added
  return req.history == null || !(req.history >= 0)
    ? context
    : Math.min(context, req.history + added)
}

/** A request's price as it can be billed. A provider keeps the longest cache
 * lifetime it offers that is not over what the request asks
 * (`Request.cacheRetention`), or its default, so only a request asking an
 * hour can write to the hour's cache at its dearer tariff. */
export let retained = (price: Price, seconds = 0, shared = 0): Price => {
  let kept = {
    ...Math.max(seconds, shared) >= HOUR ? {} : { cache_write_1h: undefined },
    ...shared >= 43_200 ? {} : { cache_write_12h: undefined },
  }
  return {
    ...price,
    ...kept,
    ...price.long ? { long: { ...price.long, ...kept } } : {},
  }
}
let HOUR = 3600

let valid = (n: number) => Number.isFinite(n) && n >= 0
let upward = (dollars: number) => Math.ceil(dollars * 1e12) / 1e12

/** The most output affordable after reserving every input token at its highest
 * possible tariff, and `searches` web searches at theirs. The returned dollars
 * cover that entire call; a provider must enforce the returned output token
 * limit before it spends anything. */
export let affordable = (
  price: Price,
  input: number,
  remaining: number,
  tokens = 4096,
  searches = 0,
): Affordable | null => {
  // The input is a bound, so a prompt that may pass a long-context threshold
  // is reserved at the long rates.
  price = tier(price, input)
  let rates = [
    price.input,
    price.cached ?? price.input,
    price.cache_write ?? price.input,
    price.cache_write_1h ?? price.cache_write ?? price.input,
    price.cache_write_12h ?? price.cache_write ?? price.input,
  ]
  if (
    !rates.every(valid) || !valid(price.output) || !valid(input) ||
    !valid(remaining) || !valid(price.web_search ?? 0) ||
    !Number.isSafeInteger(searches) || searches < 0 ||
    !Number.isSafeInteger(input) || !Number.isSafeInteger(tokens) ||
    tokens < 0 ||
    tokens == 0 && price.output > 0
  ) return null
  let fixed = upward(
    input * Math.max(...rates) / 1e6 + searches * (price.web_search ?? 0),
  )
  if (fixed > remaining) return null
  // A claim checks its own reservation. Inverting the price by division
  // can lose the last token to rounding, so compare the same rounded cost
  // throughout and search only when the whole reply doesn't fit.
  let cost = (n: number) => upward(fixed + n * price.output / 1e6)
  let dollars = cost(tokens)
  if (dollars <= remaining) return { tokens, dollars }
  let low = 0, high = tokens
  while (high - low > 1) {
    let mid = low + Math.floor((high - low) / 2)
    if (cost(mid) <= remaining) low = mid
    else high = mid
  }
  return low ? { tokens: low, dollars: cost(low) } : null
}

/** Measured dollars require reported cost or complete usage. Input the
 * provider classified (it said how many tokens it wrote to the cache, none
 * included) is weighed as it said; unclassified input uses its highest cache
 * tariff; missing usage stays unknown. */
export let measured = (
  reply: { cost?: number; costReported?: boolean; usage?: Usage },
  price: Price | undefined,
): { dollars: number; reported: boolean } | undefined => {
  if (reply.cost != null) {
    return { dollars: reply.cost, reported: reply.costReported ?? true }
  }
  let n = reply.usage
  if (
    !price || n?.input_tokens == null ||
    price.output > 0 && n.output_tokens == null ||
    !Object.values(n ?? {}).every((count) =>
      count == null || Number.isSafeInteger(count) && count >= 0
    )
  ) {
    return undefined
  }
  if (n.cache_write_tokens != null) {
    return { dollars: weigh(price, n), reported: false }
  }
  price = tier(price, promptTokens(n))
  let input = Math.max(
    price.input,
    price.cached ?? price.input,
    price.cache_write ?? price.input,
    price.cache_write_1h ?? price.cache_write ?? price.input,
    price.cache_write_12h ?? price.cache_write ?? price.input,
  )
  return { dollars: weigh({ ...price, input }, n), reported: false }
}

/** A conservative charge where the caller explicitly accounts unknown usage. */
export let charged = (
  reply: { cost?: number; costReported?: boolean; usage?: Usage },
  price: Price | undefined,
  maximum: number,
): { dollars: number; reported: boolean } =>
  measured(reply, price) ?? { dollars: maximum, reported: false }
