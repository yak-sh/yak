// OpenRouter's own listing, in the provider-neutral model row shape.
import { AttemptFailure } from '@yaks/outside'
import type { Listed } from '@yaks/model'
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
  pricing?: {
    prompt?: string
    completion?: string
    input_cache_read?: string
    input_cache_write?: string
    input_cache_write_1h?: string
    web_search?: string
  }
}

// Dollars per token as OpenRouter writes them, per million as a price says,
// without the float noise of the product (0.00000625 → 6.25).
let perMillion = (s: string) => Number((Number(s) * 1e6).toPrecision(12))

export let listed = (r: Row): Listed => ({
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
  ...r.pricing?.prompt != null && r.pricing.completion != null
    ? {
      price: {
        input: perMillion(r.pricing.prompt),
        output: perMillion(r.pricing.completion),
        ...r.pricing.input_cache_read != null
          ? { cached: perMillion(r.pricing.input_cache_read) }
          : {},
        ...r.pricing.input_cache_write != null
          ? { cache_write: perMillion(r.pricing.input_cache_write) }
          : {},
        ...r.pricing.input_cache_write_1h != null
          ? { cache_write_1h: perMillion(r.pricing.input_cache_write_1h) }
          : {},
        ...Number(r.pricing.web_search)
          ? { web_search: Number(r.pricing.web_search) }
          : {},
      },
    }
    : {},
})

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
      if (res.ok) return (await res.json() as { data: Row[] }).data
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
