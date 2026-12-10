// Lulu's wire adapter. HTTP and credential sentinels are supplied by the app;
// quoting never submits a job. https://api.lulu.com/api-docs/openapi-specs/openapi_public.yml
import { shipping } from './layout.ts'
import { AccessError, InputError } from './refusal.ts'

export type Address = {
  name: string
  street1: string
  street2?: string
  city: string
  state_code?: string
  country_code: string
  postcode: string
  phone_number: string
  email?: string
}

export type Print = {
  title: string
  contact: string
  pages: number
  package: string
  quantity: number
  address: Address
  shipping: string
  currency: string
}

export type Files = { interior: string; cover: string }
export type Receipt = {
  id: string
  reference: string
  status: string
  changed: string
  message: string
  tracking: string[]
}
export type Cost = {
  currency: string
  subtotal: number
  tax: number
  total: number
  shipping: number
}
/** Lulu's estimate of when a book sent at one shipping level arrives:
 * the earliest and latest delivery dates, as ISO dates. */
export type Arrival = { earliest: string; latest: string }
export type Lookup = { found: Receipt } | { absent: true }
export type Printer = {
  quote: (input: Print) => Promise<Cost>
  arrival: (input: Print) => Promise<Arrival>
  find: (reference: string) => Promise<Lookup>
  submit: (reference: string, print: Print, files: Files) => Promise<Receipt>
  status: (id: string) => Promise<Receipt>
  cancel: (id: string) => Promise<void>
}

type Json = Record<string, unknown>
type Option = {
  level?: string
  min_delivery_date?: string
  max_delivery_date?: string
}
type Wire = {
  id?: string | number
  external_id?: string
  status?: { name?: string; changed?: string; message?: string }
  line_items?: { tracking_urls?: string[] }[]
  items?: { tracking_urls?: string[] }[]
  count?: number
  results?: Wire[]
  currency?: string
  total_cost_excl_tax?: string
  total_tax?: string
  total_cost_incl_tax?: string
  shipping_cost?: { total_cost_excl_tax?: string }
  name?: string
}
export class ProviderError extends Error {}

/** What a failed answer said, short: Lulu's error, or the egress's refusal,
 * neither of which holds a credential. */
let said = async (response: Response) =>
  (await response.text()).replace(/\s+/g, ' ').trim().slice(0, 300)

// A failed answer as what to throw: the egress refusing this caller is said
// to them; anything else is Lulu's failure.
let failure = async (response: Response, what: string) => {
  let text = await said(response)
  return response.status == 403 &&
      text.startsWith('yaks.app refused this call:')
    ? new AccessError(`Lulu cannot be reached for you: ${text}`)
    : new ProviderError(`${what} failed (${response.status}): ${text}`)
}

let words = (level: string) => shipping[level] ?? level
let either = (all: string[]) =>
  all.length < 2
    ? all.join('')
    : `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`

/** Why a book can't go at the chosen level, and the levels it can go at. */
let unshipped = (level: string, options: Option[]) => {
  let levels = new Set(options.map((o) => o.level))
  let offered = Object.keys(shipping).filter((l) => levels.has(l)).map(words)
  return offered.length
    ? `Lulu doesn't ship this book to this address by ${words(level)}. Choose ${
      either(offered)
    }.`
    : "Lulu doesn't ship this book to this address."
}

export let cents = (value: unknown): number => {
  if (typeof value != 'string' || !/^\d+(\.\d{1,2})?$/.test(value)) {
    throw new ProviderError('Lulu returned an invalid monetary amount')
  }
  let amount = Math.round(Number(value) * 100)
  if (!Number.isSafeInteger(amount)) {
    throw new ProviderError('Lulu amount exceeds supported precision')
  }
  return amount
}

let receipt = (body: Wire): Receipt => {
  if (body.id == null || !body.status?.name || !body.external_id) {
    throw new ProviderError('Lulu returned an incomplete print receipt')
  }
  return {
    id: String(body.id),
    reference: body.external_id,
    status: body.status.name,
    changed: body.status.changed ?? '',
    message: body.status.message ?? '',
    tracking: (body.line_items ?? body.items ?? []).flatMap((item) =>
      item.tracking_urls ?? []
    ),
  }
}

export let validPrint = (input: Print): Print => {
  if (
    !Number.isSafeInteger(input.quantity) || input.quantity < 1 ||
    !Number.isSafeInteger(input.pages) || input.pages < 1 || !input.package ||
    !input.shipping || !input.currency || !input.title || !input.contact
  ) throw new InputError('Incomplete print specification')
  let a = input.address
  if (
    ![a.name, a.street1, a.city, a.country_code, a.postcode].every((s) =>
      typeof s === 'string' && s.trim()
    ) ||
    typeof a.phone_number !== 'string' ||
    !/^\+?[\d\s\-./()]{8,20}$/.test(a.phone_number)
  ) {
    throw new InputError(
      'A complete shipping address and phone number are required',
    )
  }
  return input
}

let lines = (
  input: Print,
) => [{
  page_count: input.pages,
  pod_package_id: input.package,
  quantity: input.quantity,
}]
let destination = (input: Print) => ({
  shipping_address: input.address,
  shipping_level: input.shipping,
})

/** Credentials may be platform sentinels; only outbound fetch resolves them. */
export let lulu = (config: {
  key: string
  secret: string
  base: 'https://api.sandbox.lulu.com' | 'https://api.lulu.com'
  fetch: typeof fetch
}): Printer => {
  // Called bare: a Worker's fetch refuses `config` as its `this`.
  let send = config.fetch
  let call = async <T = Wire>(
    path: string,
    method = 'GET',
    body?: Json,
  ): Promise<T> => {
    // The key and secret go as one Basic credential, as Lulu's docs and the
    // lulu integration say; the egress swaps the sentinel in either half.
    let token = await send(
      `${config.base}/auth/realms/glasstree/protocol/openid-connect/token`,
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${btoa(`${config.key}:${config.secret}`)}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
      },
    )
    if (!token.ok) throw await failure(token, 'Lulu authentication')
    let auth = await token.json()
    if (!auth.access_token) {
      throw new ProviderError('Lulu authentication returned no token')
    }
    let response = await send(`${config.base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${auth.access_token}`,
        'content-type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) {
      throw await failure(response, `Lulu ${method} ${path.split('?')[0]}`)
    }
    return response.json()
  }
  let find = async (reference: string): Promise<Lookup> => {
    let seen = 0, count: number | undefined, matches: Receipt[] = []
    for (let page = 1;; page++) {
      let query = new URLSearchParams({
        search: reference,
        page: String(page),
        page_size: '100',
      })
      let body = await call(`/print-jobs/?${query}`)
      if (
        typeof body.count !== 'number' || !Number.isSafeInteger(body.count) ||
        body.count < 0 || !Array.isArray(body.results) ||
        (count !== undefined && count !== body.count)
      ) throw new ProviderError('Lulu lookup returned inconsistent results')
      count = body.count
      seen += body.results.length
      matches.push(
        ...body.results.filter((job) => job.external_id === reference).map(
          receipt,
        ),
      )
      if (seen >= count!) break
      if (!body.results.length) {
        throw new ProviderError(
          'Lulu lookup returned an incomplete result set',
        )
      }
    }
    if (seen !== count || matches.length > 1) {
      throw new ProviderError('Lulu lookup returned ambiguous results')
    }
    return matches.length ? { found: matches[0] } : { absent: true }
  }
  return {
    find,
    quote: async (input) => {
      validPrint(input)
      let body = await call('/print-job-cost-calculations/', 'POST', {
        line_items: lines(input),
        ...destination(input),
        currency: input.currency,
      })
      if (!body.currency) {
        throw new ProviderError('Lulu quote returned no currency')
      }
      let result = {
        currency: body.currency,
        subtotal: cents(body.total_cost_excl_tax),
        tax: cents(body.total_tax),
        total: cents(body.total_cost_incl_tax),
        shipping: cents(body.shipping_cost?.total_cost_excl_tax),
      }
      if (
        result.currency?.toUpperCase() !== input.currency.toUpperCase() ||
        result.total !== result.subtotal + result.tax || result.total <= 0 ||
        result.shipping > result.subtotal
      ) {
        throw new ProviderError('Lulu quote currency or totals disagree')
      }
      return result
    },
    arrival: async (input) => {
      validPrint(input)
      let a = input.address
      let options = await call<Option[]>('/shipping-options/', 'POST', {
        currency: input.currency,
        line_items: lines(input),
        shipping_address: {
          street1: a.street1,
          city: a.city,
          postcode: a.postcode,
          country: a.country_code,
          ...(a.state_code ? { state: a.state_code } : {}),
        },
      })
      if (!Array.isArray(options)) {
        throw new ProviderError('Lulu returned no shipping options')
      }
      let chosen = options.find((o) => o.level === input.shipping)
      if (!chosen) throw new InputError(unshipped(input.shipping, options))
      let date = (value?: string) => {
        if (!value || Number.isNaN(Date.parse(value))) {
          throw new ProviderError('Lulu returned no delivery estimate')
        }
        return value.slice(0, 10)
      }
      return {
        earliest: date(chosen.min_delivery_date),
        latest: date(chosen.max_delivery_date),
      }
    },
    submit: async (reference, input, files) => {
      validPrint(input)
      let body = await call('/print-jobs/', 'POST', {
        external_id: reference,
        contact_email: input.contact,
        line_items: [{
          title: input.title,
          quantity: input.quantity,
          printable_normalization: {
            pod_package_id: input.package,
            page_count: input.pages,
            interior: { source_url: files.interior },
            cover: { source_url: files.cover },
          },
        }],
        ...destination(input),
      })
      let result = receipt(body)
      if (result.reference !== reference) {
        throw new ProviderError('Lulu returned a different order reference')
      }
      return result
    },
    status: async (id) =>
      receipt(await call(`/print-jobs/${encodeURIComponent(id)}/`)),
    cancel: async (id) => {
      let body = await call(
        `/print-jobs/${encodeURIComponent(id)}/status/`,
        'PUT',
        { name: 'CANCELED' },
      )
      if (body.name !== 'CANCELED') {
        throw new ProviderError('Lulu did not confirm cancellation')
      }
    },
  }
}
