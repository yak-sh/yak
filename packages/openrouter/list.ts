// OpenRouter's own listing, in the provider-neutral model row shape.
import { AttemptFailure } from '@yaks/outside'
import type { Listed, Price } from '@yaks/model'
import {
  asking,
  type Heard,
  reached,
  READ,
  refusedBy,
} from '@yaks/model/asking'
import { reads } from './reads.ts'

type Row = {
  id: string
  name?: string
  context_length?: number
  top_provider?: { max_completion_tokens?: number | null }
  architecture?: { output_modalities?: string[]; input_modalities?: string[] }
  pricing?: Rates & { overrides?: Override[] }
}

type Rates = {
  prompt?: string
  completion?: string
  input_cache_read?: string
  input_cache_write?: string
  input_cache_write_1h?: string
  web_search?: string
}

type Override = Rates & {
  min_prompt_tokens?: number
  utc_start?: number
  utc_end?: number
}

// Dollars per token as OpenRouter writes them, per million as a price says,
// without the float noise of the product (0.00000625 → 6.25).
let perMillion = (s: string) => Number((Number(s) * 1e6).toPrecision(12))

let rates = (p: Rates): Partial<Price> => ({
  ...p.prompt != null ? { input: perMillion(p.prompt) } : {},
  ...p.completion != null ? { output: perMillion(p.completion) } : {},
  ...p.input_cache_read != null
    ? { cached: perMillion(p.input_cache_read) }
    : {},
  ...p.input_cache_write != null
    ? { cache_write: perMillion(p.input_cache_write) }
    : {},
  ...p.input_cache_write_1h != null
    ? { cache_write_1h: perMillion(p.input_cache_write_1h) }
    : {},
})

// Price can express one threshold, not a ladder or time-of-day rates.
let long = (p: Rates & { overrides?: Override[] }): Price['long'] => {
  let tiers = p.overrides?.filter((o) =>
    o.min_prompt_tokens != null &&
    o.utc_start == null && o.utc_end == null
  )
  if (tiers?.length != 1) return
  let [o] = tiers
  let above = o.min_prompt_tokens!
  let r = rates(o)
  if (Number.isSafeInteger(above) && above > 0 && valid(r)) {
    return { above, ...r }
  }
}

let valid = (r: Partial<Price>) =>
  Object.values(r).every((n) =>
    typeof n == 'number' && Number.isFinite(n) && n >= 0
  )

let priceOf = (p: Row['pricing']): Price | undefined => {
  if (!p || p.prompt == null || p.completion == null) return
  let r = rates(p) as Price
  if (!valid(r)) return
  let tier = long(p)
  return {
    ...r,
    ...Number(p.web_search) > 0 ? { web_search: Number(p.web_search) } : {},
    ...tier ? { long: tier } : {},
  }
}

export let listed = (r: Row): Listed => {
  let price = priceOf(r.pricing)
  return {
    name: r.id,
    ...r.name ? { label: r.name } : {},
    ...r.context_length ? { context: r.context_length } : {},
    ...r.top_provider?.max_completion_tokens
      ? { output: r.top_provider.max_completion_tokens }
      : {},
    ...r.architecture?.output_modalities
      ? {
        modalities: r.architecture.output_modalities.map((m) =>
          m == 'speech' ? 'audio' : m
        ),
      }
      : {},
    ...price ? { price } : {},
  }
}

/** A provider catalogue keeps runtime input limits separate from graph model rows. */
export type Catalogue = {
  models: Listed[]
  reads: Map<string, Record<string, number>>
}

let rows = (
  query: string,
  fetcher: typeof fetch,
  heard?: Heard,
): Promise<Row[]> =>
  asking(
    { service: 'openrouter', name: 'models', ...READ },
    async (signal) => {
      let res = await reached(
        fetcher,
        'https://openrouter.ai/api/v1/models' + query,
        { signal },
        'OpenRouter models failed',
      )
      if (res.ok) {
        let { data } = await res.json() as { data?: Row[] }
        if (
          !Array.isArray(data) || !data.length ||
          !data.every((r) => typeof r?.id == 'string')
        ) {
          throw new Error('OpenRouter models returned no usable listing')
        }
        return data
      }
      await res.body?.cancel()
      throw new AttemptFailure({
        error: refusedBy(res.status, `OpenRouter models says ${res.status}`),
        response: res,
      })
    },
    heard,
  )

export let catalogue = async (
  fetcher: typeof fetch = fetch,
  heard?: Heard,
): Promise<Catalogue> => {
  let data = await rows('', fetcher, heard)
  return {
    models: data.map(listed),
    reads: new Map(
      data.map((
        r,
      ) => [r.id, reads(r.architecture?.input_modalities ?? [])]),
    ),
  }
}

export let listing = async (fetcher: typeof fetch = fetch): Promise<Listed[]> =>
  (await catalogue(fetcher)).models

/** Speech is a provider endpoint capability, not a list kept in code. */
export let speechModels = async (
  fetcher: typeof fetch = fetch,
  heard?: Heard,
): Promise<string[]> =>
  (await rows('?output_modalities=speech', fetcher, heard)).map((r) => r.id)
