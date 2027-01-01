// A provider's numbers: what it has on offer and at what price, buying one
// onto the account a phone texts through, giving one back, and the
// toll-free verification carriers ask of a number before it texts. A
// provider gives its `Numbers` as data (./provider.ts `numbers`); nothing
// here names one.

/** What to look for. */
export type Search = {
  /** ISO country code (default US) */
  country?: string
  /** toll-free numbers only */
  tollFree?: boolean
  /** a three-digit area code */
  area?: string
  /** a two-letter state or province */
  region?: string
  /** a city or town, in `region` */
  city?: string
  /** digits the number contains */
  contains?: string
  /** exactly this number, in E.164 form, to quote it before buying */
  number?: string
  /** at most this many (default 5) */
  limit?: number
}

/** A number on offer, at its price in `currency`. */
export type Offer = {
  number: string
  /** what buying it costs once */
  upfront: number
  /** what holding it costs each month */
  monthly: number
  currency: string
  sms: boolean
  voice: boolean
  /** where the number is local to, in the provider's words, such as
   * "BATTLE CRK, MI" */
  place?: string
}

/** A call a number took or made, as its provider billed it: the time used for reconciliation,
 * how long it took, and the dollars it cost. */
export type Call = { id: string; at: string; seconds: number; cost: number }

/** A softphone's sign-in to a number's calls: the SIP server, user and
 * password. */
export type Login = { server: string; user: string; password: string }

/** A number bought: the provider's order for it, and whether it is held yet. */
export type Bought = {
  number: string
  order: string
  /** `pending` until the provider has it on the account */
  status: 'held' | 'pending'
}

/** Where an organization is. */
export type Address = {
  street: string
  street2?: string
  city: string
  /** a two-letter state or province */
  state: string
  zip: string
}

/** The kinds of organization carriers verify. */
export type Entity =
  | 'sole_proprietor'
  | 'private_profit'
  | 'public_profit'
  | 'non_profit'
  | 'government'

/**
 * What a toll-free verification asks: who sends, who answers for it, and the
 * texts it sends and how people asked for them. The fields are the carriers'
 * own, whichever provider files them.
 */
export type TollFree = {
  /** the toll-free number it verifies, in E.164 form */
  number: string
  business: {
    /** the legal name */
    name: string
    /** the name people know it by, where it differs */
    dba?: string
    website: string
    address: Address
    entity: Entity
    /** its tax or registration number: an EIN in the US */
    registration?: { number: string; type: string; country: string }
  }
  contact: { first: string; last: string; email: string; phone: string }
  /** the provider's name for what the texts are for, such as "Religious
   * Services" */
  useCase: string
  /** what the texts are, in a sentence or two */
  summary: string
  /** a text as it will be sent */
  sample: string
  /** how many a month, in the provider's bands, such as "1,000" */
  volume: string
  /** how people ask to be texted, in words */
  optIn: string
  /** pictures of where they ask */
  optInImages: string[]
  /** the text sent when someone opts in, and the answer to HELP */
  confirmation?: string
  help?: string
  /** the words that opt someone in, such as "START, YES" */
  keywords?: string
  privacy?: string
  terms?: string
  /** anything else the reviewer should know */
  more?: string
  /** the platform filing for its customer, where one does */
  reseller?: string
}

/** Where a toll-free verification stands: `pending` while carriers review
 * it, `needed` while they wait on an answer from the sender, `verified`, or
 * `rejected` with why. `said` is the provider's own word for it. */
export type Verification = {
  id: string
  number: string
  status: 'pending' | 'needed' | 'verified' | 'rejected'
  said: string
  reason?: string
}

/** Which ways a held number's calls go: `in`, calls to it ring it, and
 * `out`, calls go out as it. */
export type Ways = { in: boolean; out: boolean }

/** The directions a provider confirmed stopped before the other work failed. */
export class CallStopError extends AggregateError {
  constructor(readonly stopped: Ways, errors: unknown[]) {
    super(errors, 'The phone company could not shut all calls')
  }
}

/** Which seats may hold a softphone sign-in, and which one inherits the
 * original account. A revoked seat loses its old sign-in even if it is
 * promoted again. */
export type Voice = Ways & {
  seats: string[]
  requested?: string[]
  legacy: string | null
  revoked?: string[]
}

/** Claim one submission for a seat whose account the provider has yet to show. */
export type SubmitLogin = (seat: string) => Promise<boolean>

/** A provider's numbers, on the account its phone texts through. */
export type Numbers = {
  find: (search: Search) => Promise<Offer[]>
  /** buys a number on offer and puts its texts on the phone's profile;
   * buying one already bought onto the account for this use completes */
  buy: (number: string) => Promise<Bought>
  /** Checks an order whose submission was uncertain, without placing another. */
  ordered?: (number: string) => Promise<boolean>
  /** for a provider that sends each number's texts to a URL of its own,
   * sends a held number's texts to `callback` */
  point?: (number: string, callback: string) => Promise<void>
  /** gives a held number back; it costs nothing from then on */
  release: (number: string) => Promise<void>
  /** Removes provider resources left behind after a confirmed return. */
  cleanup?: (number: string) => Promise<void>
  /** files a toll-free verification */
  verify: (form: TollFree) => Promise<Verification>
  /** where a filed verification stands now */
  verification: (id: string) => Promise<Verification>
  /** this provider’s softphone sign-ins can only make outgoing calls */
  outboundOnly?: boolean
  /** the owner’s softphone sign-in */
  login?: (
    number: string,
    seat: string,
    voice: Voice,
    submit?: SubmitLogin,
  ) => Promise<Login>
  /** applies the call and seat policy to the number's existing sign-ins */
  allow?: (number: string, voice: Voice, submit?: SubmitLogin) => Promise<void>
  /** for a provider that bills each call, the calls a number took or made
   * after `since`, oldest first */
  calls?: (number: string, since: string) => Promise<Call[]>
  /** reread recent records for this many milliseconds to catch late arrivals */
  callOverlap?: number
}

/** A provider's {@link Numbers} kept in memory. */
export type Shelf = Numbers & {
  /** the numbers held, by number */
  held: Set<string>
  /** every verification filed, by id */
  filed: Map<string, TollFree & { status: Verification['status'] }>
}

/**
 * Numbers in memory, for tests and a box with no provider: `offers` are on
 * offer until bought, a bought number is held, and a verification is pending
 * until a test sets its status in `filed`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { shelf } from '@yaks/phone'
 * let numbers = shelf([{ number: '+18885550100', upfront: 1, monthly: 1,
 *   currency: 'USD', sms: true, voice: true }])
 * equal((await numbers.find({ tollFree: true })).length, 1)
 * equal((await numbers.buy('+18885550100')).status, 'held')
 * equal(await numbers.find({ tollFree: true }), [])
 * ```
 */
export let shelf = (offers: Offer[] = []): Shelf => {
  let held = new Set<string>()
  let filed: Shelf['filed'] = new Map()
  let free = (n: string) => /^\+18(00|33|44|55|66|77|88)/.test(n)
  let state = (id: string): Verification => {
    let form = filed.get(id)
    if (!form) throw new Error(`No verification ${id}`)
    return { id, number: form.number, status: form.status, said: form.status }
  }
  return {
    held,
    filed,
    find: (s) =>
      Promise.resolve(
        offers.filter((o) =>
          !held.has(o.number) && (!s.tollFree || free(o.number)) &&
          (!s.number || o.number == s.number) &&
          (!s.area || o.number.startsWith(`+1${s.area}`)) &&
          (!s.region || !!o.place?.endsWith(`, ${s.region}`)) &&
          (!s.contains || o.number.includes(s.contains))
        ).slice(0, s.limit ?? 5),
      ),
    buy: (number) => {
      if (held.has(number) || !offers.some((o) => o.number == number)) {
        return Promise.reject(new Error(`${number} is not on offer`))
      }
      held.add(number)
      return Promise.resolve({
        number,
        order: `order-${held.size}`,
        status: 'held',
      })
    },
    release: (number) => {
      if (!held.delete(number)) {
        return Promise.reject(new Error(`${number} is not held`))
      }
      return Promise.resolve()
    },
    verify: (form) => {
      let id = `verification-${filed.size + 1}`
      filed.set(id, { ...form, status: 'pending' })
      return Promise.resolve(state(id))
    },
    verification: (id) => Promise.resolve().then(() => state(id)),
  }
}

/** A number a space holds, as its `phone_line` row says. */
/** Who answers a held number's calls: the space's Operator, or one greeting. */
export type Calls = 'operator' | 'greeting'

/**
 * Who answers calls to a held number: where its owner pointed them
 * (`calls`), else they follow its texts, to the Operator while the space
 * itself wears the number (`worn`) and to the greeting otherwise.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { answerer } from '@yaks/phone'
 * equal(answerer({}, true), 'operator')
 * equal(answerer({}, false), 'greeting')
 * equal(answerer({ calls: 'operator' }, false), 'operator')
 * ```
 */
export let answerer = (
  line: { calls?: Calls | null },
  worn: boolean,
): Calls => line.calls ?? (worn ? 'operator' : 'greeting')

export type PhoneLine = {
  eid: string
  number: string
  via: string
  space: string
  upfront: number
  monthly: number
  at: string
  verification: string | null
  /** texts to people who know it; absent on a line bought before it was
   * kept, which texted */
  sms: boolean
  /** calls, both ways */
  voice: boolean
  /** the 10DLC campaign its texts to many are registered under */
  campaign: string | null
  /** in the shared pool of numbers */
  pool: boolean
  /** where its owner pointed its calls, where they have ({@link answerer}) */
  calls?: Calls | null
  legacySeat?: string | null
  ordering?: string | null
  returned?: string | null
  /** when it entered the trash, where it has */
  trashed: { at: string } | null
}

/** Where to look for a local number near a person, and why there; `wider`
 * says why its state alone, where a city is named. */
export type Near = {
  area?: string
  state?: string
  city?: string
  why: string
  wider?: string
}
