// Lulu's wire adapter. HTTP and credential sentinels are supplied by the app;
// quoting never submits a job. https://api.lulu.com/api-docs/openapi-specs/openapi_public.yml
import { type Clock, system } from '@yaks/fp'
import {
  AttemptFailure,
  call as outside,
  CallFailed,
  type Failure,
  type Observe,
  type Operation,
} from '@yaks/outside'
import { book } from './catalog.ts'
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
  /** Where the tracking link goes when the book ships, when that is not the
   * email given at checkout. */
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
  /** The printer's estimates for this job, where it gives them: when it
   * leaves the printer, and when it arrives. */
  dispatch?: Dates
  arrival?: Arrival
}
export type Cost = {
  currency: string
  /** The books, Lulu's once-an-order `fee` and shipping, before tax. */
  subtotal: number
  tax: number
  total: number
  shipping: number
  fee?: number
}
/** An estimate's earliest and latest days, as ISO dates. */
export type Dates = { earliest: string; latest: string }
/** Lulu's estimate of when a book sent at one shipping level arrives. */
export type Arrival = Dates
/** A shipping level Lulu ships a book at to an address, and its estimate. */
export type Level = { level: string; arrival: Arrival }
export type Lookup = { found: Receipt } | { absent: true }
export type Printer = {
  quote: (input: Print) => Promise<Cost>
  /** The levels Lulu ships the book at to its address, slowest first,
   * whichever level `input` names. */
  levels: (input: Print) => Promise<Level[]>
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
  estimated_shipping_dates?: {
    dispatch_min?: string
    dispatch_max?: string
    arrival_min?: string
    arrival_max?: string
  }
  line_items?: { tracking_urls?: string[] }[]
  items?: { tracking_urls?: string[] }[]
  count?: number
  results?: Wire[]
  currency?: string
  total_cost_excl_tax?: string
  total_tax?: string
  total_cost_incl_tax?: string
  shipping_cost?: { total_cost_excl_tax?: string }
  fulfillment_cost?: { total_cost_excl_tax?: string }
  name?: string
}
/** Lulu failing to answer, or answering what cannot be used. One an observer
 * already heard of is `counted` and named as @yaks/outside names it, so it is
 * not reported again. */
export class ProviderError extends Error {
  readonly counted: boolean
  constructor(message: string, readonly status?: number, cause?: CallFailed) {
    super(message, { cause })
    this.counted = !!cause?.counted
    if (this.counted) this.name = 'Unanswered'
  }
}

/** What a failed answer said, short: Lulu's error, or the egress's refusal,
 * neither of which holds a credential. */
let said = async (response: Response) =>
  (await response.text()).replace(/\s+/g, ' ').trim().slice(0, 300)

// A failed answer as what to throw: the egress refusing this caller is said
// to them; anything else is Lulu's failure.
let failure = async (
  response: Response,
  what: string,
  cause?: CallFailed,
) => {
  let text = await said(response)
  return response.status == 403 &&
      text.startsWith('yaks.app refused this call:')
    ? new AccessError(`The printer cannot be reached for you: ${text}`)
    : new ProviderError(
      `${what} failed (${response.status}): ${text}`,
      response.status,
      cause,
    )
}

// What Lulu is asked. Pricing a book and listing its shipping levels are POSTs
// that change nothing, so they are asked again as a read is, and so is a
// sign-in. Lulu takes no idempotency key: a job is submitted once, and one
// whose answer was lost is looked for by its reference (./fulfillment.ts). A
// cancellation goes once too, its job's status read after it.
let READ = { replay: { kind: 'read' }, attempts: 2 } as const
let ONCE = { replay: { kind: 'never' } } as const
let ASKS = {
  signIn: { name: 'sign in', ...READ },
  status: { name: 'read a print job', ...READ },
  find: { name: 'find a print job', ...READ },
  quote: { name: 'price a print job', ...READ },
  levels: { name: 'list shipping levels', ...READ },
  submit: { name: 'submit a print job', ...ONCE },
  cancel: { name: 'cancel a print job', ...ONCE },
} satisfies Record<string, Omit<Operation, 'service'>>

// Lulu answers a burst with 429, and now and then a 500 of its own, and
// answers the same ask a moment later: after the Retry-After it names, up to
// five seconds, or else after one.
let retryDelay = ({ response }: Failure) => {
  let after = response instanceof Response
    ? Number(response.headers.get('retry-after'))
    : 0
  return after > 0 && after <= 5 ? after * 1000 : 1000
}
let stalled = (e: unknown): e is CallFailed =>
  e instanceof CallFailed && e.raw instanceof DOMException &&
  e.raw.name == 'TimeoutError'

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

let dates = (earliest?: string, latest?: string): Dates | undefined =>
  earliest && latest
    ? { earliest: earliest.slice(0, 10), latest: latest.slice(0, 10) }
    : undefined

let receipt = (body: Wire): Receipt => {
  if (body.id == null || !body.status?.name || !body.external_id) {
    throw new ProviderError('Lulu returned an incomplete print receipt')
  }
  let said = body.estimated_shipping_dates
  let dispatch = dates(said?.dispatch_min, said?.dispatch_max)
  let arrival = dates(said?.arrival_min, said?.arrival_max)
  return {
    ...dispatch && { dispatch },
    ...arrival && { arrival },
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

// The most characters Lulu takes in each address field it caps, as its
// OpenAPI spec says, with the field in a customer's words.
let caps: [keyof Address, number, string][] = [
  ['name', 35, 'The name'],
  ['street1', 30, 'The street address'],
  ['street2', 30, 'The apartment or unit line'],
  ['city', 30, 'The city'],
  ['postcode', 64, 'The postal code'],
]
let length = (text = '') => [...text].length

/** A street too long for one of Lulu's lines, broken between words onto the
 * free second line when both halves fit, so nothing is lost. */
let split = (a: Address): Address => {
  if (length(a.street1) <= 30 || a.street2?.trim()) return a
  let words = a.street1.trim().split(/\s+/), n = words.length
  while (n > 1 && length(words.slice(0, n).join(' ')) > 30) n--
  let street2 = words.slice(n).join(' ')
  return street2 && length(street2) <= 30
    ? { ...a, street1: words.slice(0, n).join(' ').replace(/,$/, ''), street2 }
    : a
}

/** The address as Lulu takes it, or a refusal naming the field it won't. */
let fit = (address: Address): Address => {
  let a = split(address)
  for (let [field, most, words] of caps) {
    let n = length(a[field])
    if (n > most) {
      throw new InputError(
        `${words} (${field}) is ${n} characters; it can be at most ${most}. Shorten it.`,
      )
    }
  }
  if (!/^[A-Za-z]{2}$/.test(a.country_code)) {
    throw new InputError(
      "The country (country_code) must be the country's two-letter code, such as US.",
    )
  }
  return a
}

// The letters Lulu foil-stamps on a linen spine, as its API docs list them.
let foil =
  /^[A-Za-z0-9 \[\];',./!`^&*()~+=:?"\]ˇ˘°´¨¸¯\-ØŁÀÁÃĀÄĂĆČÇĎÈÉËĒĔĚĞÌÍĨÏĪĬĽĹÑŃŇÒÓÕÖŌŎŔŘŚŞŠŢŤÙÚŨŪÜŬÝŸŹŽàáãäāăćčçďèéëēĕěğìíĩïīĭľĺñńňòóõöōŏŕřśşšţťùúũūüŭýÿźž]*$/

/** The title Lulu foil-stamps on a linen hardcover's spine: the book's
 * title, if it fits there, with typographic quotes made plain. */
/// stamp('Maya’s “Big” Day') -> 'Maya\'s "Big" Day'
/// stamp('A title far, far too long for a spine of linen') throws '42'
export let stamp = (title: string): string => {
  let text = title.trim().replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
  if ([...text].length > 42) {
    throw new InputError(
      `A linen hardcover's spine is stamped with its title, which can be at most 42 characters; "${text}" is ${
        [...text].length
      }. Shorten the title or choose another binding.`,
    )
  }
  if (!foil.test(text)) {
    throw new InputError(
      "A linen hardcover's spine is stamped in Latin letters, digits and common punctuation only. Change the title or choose another binding.",
    )
  }
  return text
}
let linen = (input: Print) => book(input.package)?.binding === 'linen'

/** The print as Lulu takes it, its address fitted to Lulu's fields, or a
 * refusal to say to the customer. */
export let validPrint = (input: Print): Print => {
  if (
    !Number.isSafeInteger(input.quantity) || input.quantity < 1 ||
    !Number.isSafeInteger(input.pages) || input.pages < 1 || !input.package ||
    !input.currency || !input.title || !input.contact
  ) throw new InputError('Incomplete print specification')
  if (linen(input)) stamp(input.title)
  let a = input.address
  if (
    ![a.name, a.street1, a.city, a.country_code, a.postcode].every((s) =>
      typeof s === 'string' && s.trim()
    ) || (a.street2 != null && typeof a.street2 !== 'string') ||
    typeof a.phone_number !== 'string' ||
    !/^\+?[\d\s\-./()]{8,20}$/.test(a.phone_number)
  ) {
    throw new InputError(
      'Enter the full shipping address and a phone number.',
    )
  }
  if (a.email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a.email)) {
    throw new InputError('Enter a valid email address for shipping news.')
  }
  return { ...input, address: fit(a) }
}

let lines = (
  input: Print,
) => [{
  page_count: input.pages,
  pod_package_id: input.package,
  quantity: input.quantity,
}]
// What Lulu prices or prints is sent at one level.
let destination = (input: Print) => {
  if (!input.shipping) throw new InputError('Choose a shipping level')
  return { shipping_address: input.address, shipping_level: input.shipping }
}

// Lulu's tokens, by where they were asked and with which credentials, kept
// until a minute before they expire: Lulu answers a sign-in per call with 429
// once a quote asks a few shipping levels at once.
let tokens = new Map<string, { token: Promise<string>; until: number }>()

/** Credentials may be platform sentinels; only outbound fetch resolves them. */
export let lulu = (config: {
  key: string
  secret: string
  base: 'https://api.sandbox.lulu.com' | 'https://api.lulu.com'
  fetch: typeof fetch
  /** What a token's life is told by, and an ask Lulu was too busy for waits
   * on before it is asked again. */
  clock?: Clock
  /** Hears how Lulu fares (@yaks/outside). */
  observe?: Observe
  /** How long to wait for each answer to a sign-in or a job status read. */
  statusWait?: number
}): Printer => {
  // Called bare: a Worker's fetch refuses `config` as its `this`.
  let send = config.fetch
  let clock = config.clock ?? system
  let now = clock.now
  // One ask, its answer read whole within its try. An answer Lulu was too busy
  // to give is thrown as its failure once it is not asked again.
  let ask = async (
    operation: Omit<Operation, 'service'>,
    what: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> => {
    try {
      return await outside(
        { service: 'lulu', transient: () => true, retryDelay, ...operation },
        async (signal) => {
          let answer = await send(`${config.base}${path}`, { ...init, signal })
          let response = new Response(await answer.arrayBuffer(), answer)
          if (response.status == 429 || response.status >= 500) {
            throw new AttemptFailure({ response })
          }
          return response
        },
        { clock, observe: config.observe },
      )
    } catch (e) {
      if (!(e instanceof CallFailed && e.raw instanceof Response)) throw e
      throw await failure(e.raw, what, e)
    }
  }
  let attemptTimeout = config.statusWait ?? 5_000
  // The key and secret go as one Basic credential, as Lulu's docs and the
  // lulu integration say; the egress swaps the sentinel in either half.
  let signIn = async () => {
    let token = await ask(
      { ...ASKS.signIn, attemptTimeout },
      'Lulu authentication',
      '/auth/realms/glasstree/protocol/openid-connect/token',
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${btoa(`${config.key}:${config.secret}`)}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
      },
    ).catch((e) => {
      if (!stalled(e)) throw e
      throw new ProviderError(
        'Lulu authentication failed (504): Lulu did not answer its sign-in',
        504,
        e,
      )
    })
    if (!token.ok) throw await failure(token, 'Lulu authentication')
    let auth = await token.json()
    if (!auth.access_token) {
      throw new ProviderError('Lulu authentication returned no token')
    }
    let life = Number(auth.expires_in)
    return {
      token: auth.access_token as string,
      // Seconds Lulu gives it, less a minute; none said, none kept.
      for: Number.isFinite(life) && life > 120 ? (life - 60) * 1000 : 0,
    }
  }
  let at = `${config.base}\n${config.key}\n${config.secret}`
  let bearer = () => {
    let kept = tokens.get(at)
    if (kept && kept.until > now()) return kept.token
    // Asks while one sign-in is out share it.
    let mine = { token: Promise.resolve(''), until: Infinity }
    tokens.set(at, mine)
    let asked = signIn()
    asked.then(
      (got) => mine.until = now() + got.for,
      () => tokens.get(at) == mine && tokens.delete(at),
    )
    return mine.token = asked.then((got) => got.token)
  }
  let call = async <T = Wire>(
    operation: Omit<Operation, 'service'>,
    path: string,
    method = 'GET',
    body?: Json,
  ): Promise<T> => {
    let token = await bearer()
    let what = `Lulu ${method} ${path.split('?')[0]}`
    let response = await ask(operation, what, path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) throw await failure(response, what)
    return response.json()
  }
  let status = async (id: string): Promise<Receipt> => {
    try {
      return receipt(
        await call(
          { ...ASKS.status, attemptTimeout },
          `/print-jobs/${encodeURIComponent(id)}/`,
        ),
      )
    } catch (e) {
      if (!stalled(e)) throw e
      throw new ProviderError(
        'Lulu did not answer its print job status read',
        undefined,
        e,
      )
    }
  }
  let find = async (reference: string): Promise<Lookup> => {
    let seen = 0, count: number | undefined, matches: Receipt[] = []
    for (let page = 1;; page++) {
      let query = new URLSearchParams({
        search: reference,
        page: String(page),
        page_size: '100',
      })
      let body = await call(ASKS.find, `/print-jobs/?${query}`)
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
    quote: async (print) => {
      let input = validPrint(print)
      let body = await call(
        ASKS.quote,
        '/print-job-cost-calculations/',
        'POST',
        {
          line_items: lines(input),
          ...destination(input),
          currency: input.currency,
        },
      )
      if (!body.currency) {
        throw new ProviderError('Lulu quote returned no currency')
      }
      let result = {
        currency: body.currency,
        subtotal: cents(body.total_cost_excl_tax),
        tax: cents(body.total_tax),
        total: cents(body.total_cost_incl_tax),
        shipping: cents(body.shipping_cost?.total_cost_excl_tax),
        // Without it the fee is priced with each copy, as it was.
        fee: body.fulfillment_cost
          ? cents(body.fulfillment_cost.total_cost_excl_tax)
          : 0,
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
    levels: async (print) => {
      let input = validPrint(print)
      let a = input.address
      let options = await call<Option[]>(
        ASKS.levels,
        '/shipping-options/',
        'POST',
        {
          currency: input.currency,
          line_items: lines(input),
          shipping_address: {
            street1: a.street1,
            city: a.city,
            postcode: a.postcode,
            country: a.country_code,
            ...(a.state_code ? { state: a.state_code } : {}),
          },
        },
      )
      if (!Array.isArray(options)) {
        throw new ProviderError('Lulu returned no shipping options')
      }
      let date = (value?: string) => {
        if (!value || Number.isNaN(Date.parse(value))) {
          throw new ProviderError('Lulu returned no delivery estimate')
        }
        return value.slice(0, 10)
      }
      // Only the levels a buyer has words for, in their order.
      return Object.keys(shipping).flatMap((level) => {
        let option = options.find((o) => o.level === level)
        return option
          ? [{
            level,
            arrival: {
              earliest: date(option.min_delivery_date),
              latest: date(option.max_delivery_date),
            },
          }]
          : []
      })
    },
    submit: async (reference, print, files) => {
      let input = validPrint(print)
      let body = await call(ASKS.submit, '/print-jobs/', 'POST', {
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
            ...(linen(input) &&
              { foil_stamp_title_text: stamp(input.title) }),
          },
        }],
        ...destination(input),
        // Without an email here Lulu gives the carrier its account's own.
        shipping_address: {
          ...input.address,
          email: input.address.email || input.contact,
        },
      })
      let result = receipt(body)
      if (result.reference !== reference) {
        throw new ProviderError('Lulu returned a different order reference')
      }
      return result
    },
    status,
    cancel: async (id) => {
      let body = await call(
        ASKS.cancel,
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
