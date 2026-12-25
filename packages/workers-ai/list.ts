// Workers AI's binding listing and published model page, never a code catalogue.
import { type Listed, ModelError, type Price } from '@yaks/model'
import { type Scope, sharing, system } from '@yaks/fp'
import { call, original } from '@yaks/outside'
import { music } from './audio.ts'
import { docs, type Heard, looking } from './outside.ts'
import { pageReads } from './reads.ts'

export type Listing = {
  name: string
  task?: { name: string }
  properties?: { property_id: string; value: string }[]
}

let speaks = (kind: string) => /text[- ]to[- ]speech/i.test(kind)

export let listed = (r: Listing): Listed => {
  let props = new Map(r.properties?.map((p) => [p.property_id, p.value]))
  let context = Number(
    props.get('context_window') ?? props.get('context_length'),
  )
  return {
    name: r.name,
    label: r.name.split('/').at(-1),
    ...context > 0 ? { context } : {},
    ...r.task?.name
      ? {
        modalities: [
          /audio|speech|music/i.test(r.task.name)
            ? 'audio'
            : /image/i.test(r.task.name)
            ? 'image'
            : 'text',
        ],
      }
      : {},
  }
}

// The catalogue's Text Classification category also includes rerankers. Only
// this model's documented input is known to be one text string.
export let singleTextClassifier = (name: string) =>
  name == '@cf/huggingface/distilbert-sst-2-int8'

export let pagePrice = (body: string, name = ''): Price | undefined => {
  if (
    singleTextClassifier(name) && /^Text Classification[^\S\r\n]*•/im.test(body)
  ) {
    let rate = Number(
      body.match(
        /^\| Unit Pricing\s*\|\s*\$(\d+(?:\.\d+)?) per (?:M|million) input tokens\s*\|[^\S\r\n]*$/im,
      )?.[1],
    )
    if (Number.isFinite(rate)) return { input: rate, output: 0 }
  }
  let input = body.match(/\$([\d.]+) per (?:M|million) input tokens/i)
  let output = body.match(/\$([\d.]+) per (?:M|million) output tokens/i)
  let cache = body.match(/\$([\d.]+) per (?:M|million) cached input tokens/i)
  return input && (output || /Text Embeddings/i.test(body))
    ? {
      input: Number(input[1]),
      output: output ? Number(output[1]) : 0,
      ...cache ? { cached: Number(cache[1]) } : {},
    }
    : undefined
}

export type Published = Listed & {
  /** Dollars per thousand input characters for a native speech call. */
  speechPerThousand?: number
  /** Dollars per native ResNet-50 image classification. */
  imageClassificationPerRequest?: number
}

export const resnet = '@cf/microsoft/resnet-50'

let imageClassificationPrice = (body: string): number | undefined => {
  if (!/^Image Classification[^\S\r\n]*•/im.test(body)) return
  let rate = Number(
    body.match(
      /^\| Unit Pricing[^\S\r\n]*\|[^\S\r\n]*\$(\d+(?:\.\d+)?) per inference request[^\S\r\n]*\|[^\S\r\n]*$/im,
    )?.[1],
  )
  if (Number.isFinite(rate)) return rate
}

let speechPrice = (body: string): number | undefined => {
  if (!/^Text[- ]to[- ]Speech\s*•/im.test(body)) return
  let rate = Number(
    body.match(
      /Unit Pricing\s*\|\s*\$(\d+(?:\.\d+)?) per 1k (?:input )?characters\b/i,
    )?.[1],
  )
  if (Number.isFinite(rate)) return rate
}

type Info = { model: Published; reads: Record<string, number> }

export class ModelPageMissing extends Error {
  constructor(model: string, options?: ErrorOptions) {
    super(
      `Cloudflare has no matching Workers AI model page for ${model} (404)`,
      options,
    )
    this.name = 'ModelPageMissing'
  }
}

let modelPage = async (name: string, fetcher: typeof fetch, heard: Heard) => {
  let parts = name.split('/')
  if (parts.some((part) => !part || part == '.' || part == '..')) {
    throw new ModelError('model', `Invalid Workers AI model name: ${name}`)
  }
  let path = parts.map(encodeURIComponent).join('/')
  let legacy = `workers-ai/models/${encodeURIComponent(parts.at(-1)!)}`
  // The unified catalogue keeps the full ID, including @cf. Dropping it
  // can send the pricing lookup to the third-party model of the same name.
  for (let page of [legacy, `ai/models/${path}`]) {
    let what = `Workers AI model page for ${name}`
    let body = await docs(page, what, fetcher, heard)
    if (body == null) continue
    // A short legacy URL can be shared by models from different vendors.
    let id = body.match(/^Model ID[ \t]*\r?\n\s*`([^`\r\n]+)`/m)?.[1]
    if (id == name || !id && (page == legacy || !name.startsWith('@cf/'))) {
      return body
    }
  }
  throw new ModelPageMissing(name)
}

let readInfo = async (
  name: string,
  fetcher: typeof fetch,
  heard: Heard,
): Promise<Info> => {
  let body = await modelPage(name, fetcher, heard)
  let context = body.match(/Context Window[^\n]*?([\d,]+) tokens/i)
  let price = pagePrice(body, name)
  let speechPerThousand = speechPrice(body)
  let makes = music(name) || /^Text[- ]to[- ]Speech\s*•/im.test(body)
    ? 'audio'
    : /^Text[- ]to[- ]Image\s*•/im.test(body)
    ? 'image'
    : undefined
  let imageClassificationPerRequest = name == resnet
    ? imageClassificationPrice(body)
    : undefined
  return {
    reads: pageReads(body),
    model: {
      name,
      ...context ? { context: Number(context[1].replaceAll(',', '')) } : {},
      ...price ? { price } : {},
      ...makes ? { modalities: [makes] } : {},
      ...speechPerThousand != null ? { speechPerThousand } : {},
      ...imageClassificationPerRequest != null
        ? { imageClassificationPerRequest }
        : {},
    },
  }
}

// A model's page is read once an hour per fetch binding, the read shared by
// every caller that asks in that hour, so a stored offering never freezes an
// old price. A failed read is read again on the next ask.
let pages = new WeakMap<typeof fetch, Map<string, Info>>()

/** How a page read is shared: the clock its hour is read from, who hears how
 * it fares, and who may share one under way (@yaks/model `Lent.scope`). */
export type Reading = Heard & { scope?: Scope }

let described = (
  name: string,
  fetcher: typeof fetch,
  { clock = system, scope, observe }: Reading,
): Promise<Info> => {
  let held = pages.get(fetcher) ?? new Map()
  pages.set(fetcher, held)
  let hour = Math.floor(clock.now() / 3_600_000)
  return sharing(
    held,
    `${hour} ${name}`,
    () => readInfo(name, fetcher, { clock, observe }),
    { limit: 512, scope },
  )
}

/** Published model metadata, including unit rates for the native door. */
export let modelInfo = async (
  name: string,
  fetcher: typeof fetch = fetch,
  reading: Reading = {},
): Promise<Published> => (await described(name, fetcher, reading)).model

/** Native input types from the same cached model page. */
export let nativeReads = async (
  name: string,
  fetcher: typeof fetch = fetch,
  reading: Reading = {},
): Promise<Record<string, number>> =>
  (await described(name, fetcher, reading)).reads

export type Catalogue = {
  models?: (
    params?: { per_page?: number; page?: number; search?: string },
  ) => Promise<Listing[]>
}

let look = (
  catalogue: Catalogue,
  params: { per_page: number; search?: string },
  { clock, observe }: Heard,
): Promise<Listing[]> =>
  call(
    looking,
    async () => await catalogue.models?.(params) ?? [],
    { clock, observe },
  ).catch((e) => {
    throw original(e)
  })

/** The refusal for a model whose price is not published: the caller's to
 * correct by asking another, and the same however often it is asked. */
export let noPublishedPrice = (model: string) =>
  new ModelError(
    'model',
    `No published price for ${model}; ask another model`,
    false,
  )

/**
 * What `read` says of `model` from its page, a missing page refused as the
 * caller's to correct. A missing page does not prove a model is unavailable:
 * for a partner or bare ID it only says no price is published; for a native
 * `@cf/` ID the catalogue tells a model it does not list from one whose docs
 * are missing, and only the second stays a {@link ModelPageMissing}.
 */
export let offered = async <T>(
  model: string,
  catalogue: Catalogue,
  read: (model: string) => Promise<T>,
  heard: Heard = {},
): Promise<T> => {
  try {
    return await read(model)
  } catch (error) {
    if (!(error instanceof ModelPageMissing)) throw error
    if (!model.startsWith('@')) throw noPublishedPrice(model)
    if (!model.startsWith('@cf/') || !catalogue.models) throw error
    let matches
    try {
      matches = await look(
        catalogue,
        { search: model, per_page: 1000 },
        heard,
      )
    } catch (cause) {
      throw new ModelPageMissing(model, { cause })
    }
    if (matches.some((row) => row.name == model) || matches.length >= 1000) {
      throw error
    }
    throw new ModelError(
      'model',
      `Workers AI does not offer ${model}; ask another model`,
    )
  }
}

export let listing = async (
  ai: Catalogue,
  fetcher: typeof fetch = fetch,
  reading: Reading = {},
): Promise<Published[]> => {
  let rows = await look(ai, { per_page: 1000 }, reading)
  let entries = await Promise.all(rows.map(async (row) => {
    let entry = listed(row)
    if (!speaks(row.task?.name ?? '')) return entry
    let { speechPerThousand } = await modelInfo(row.name, fetcher, reading)
    // The native door can quote speech priced by input characters.
    if (speechPerThousand != null) return { ...entry, speechPerThousand }
  }))
  return entries.filter((entry) => entry != null)
}
