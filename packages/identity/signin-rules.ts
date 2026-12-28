// The directory's sign-in rules: code lifetimes, attempts, and person rows.
import { type Bundle, mint as uuid } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { keyEid } from '@yaks/key'
import { type Built, line, sub } from '@yaks/query'
import { mobile } from '@yaks/phone/mobile'
import {
  fallbackName,
  type NameSource,
  type PersonName,
  personNamePatch,
} from '@yaks/member/person-naming'
import type { SessionSeed } from './browser-session-rows.ts'
import type { Arrived as SignupArrival } from '@yaks/platform/directory-row'

/** Identity providers whose verified address can sign a person in. */
export type SigninProvider = Extract<NameSource, 'google' | 'apple'>

// Ten minutes, five guesses: long enough to switch to the mail app, short
// enough that a six-digit code is never worth grinding.
export let LIFE: number = 10 * 60_000
export let TRIES: number = 5

// Every guess guards one of these five counts, so prepare their wire tokens
// once rather than hashing the same small counts throughout a concurrent race.
let counts = Array.from({ length: TRIES }, (_, n) => token(n))
let counted = (tries: number | null | undefined) =>
  tries != null && Number.isInteger(tries) && tries >= 0 && tries < TRIES
    ? counts[tries]
    : token(tries)

// Three letters per browser and address per hour, with a larger inbox-wide
// ceiling so another browser can still sign in. Texts keep the three-per-number
// ceiling because each delivery costs. The per-source limit is at the door.
export let SENDS: number = 3
export let ADDRESS_SENDS: number = 30
export let WINDOW: number = 60 * 60_000

// What one visitor (`visitor`: a network, the /48 for IPv6) gets by the hour
// across every address: the codes nobody spent, mailed or texted, and the
// typed guesses that matched nothing (`barred`). A code that opens buries its
// rows and its browser's misses at that address, so a household or an office
// signing in, typos and all, counts only what it left unused. A stranger
// spraying codes across many addresses opens nothing and spends both: its
// comparisons an hour are NETWORK_MISSES guesses, each against at most SENDS
// codes. The door's per-minute ceiling (@yaks/workerd/rate `SIGNIN_RATE`)
// alone let one network ask 300 letters an hour and compare five guesses at
// each.
export let NETWORK_SENDS: number = 60
export let NETWORK_MISSES: number = 30

export type Signin = {
  entity: { eid: string }
  signin: {
    email?: string
    phone?: string
    from?: string
    person?: string
    space?: string
    browser?: string
    letter?: string
    code: string
    expires: string
    tries: number
  }
}

// One address, one spelling: a mail domain is case-insensitive and nobody
// means the spaces they paste, and a number is the same number however it is
// punctuated. What is neither comes back trimmed, for the door to refuse.
export let canon = (typed: string): string => {
  let t = typed.trim()
  return t.includes('@') ? t.toLowerCase() : mobile(t) ?? t.toLowerCase()
}

/** Whether an address (canon's) is a US mobile number, which a code reaches
 * by text. */
export let texted = (address: string): boolean => /^\+1\d{10}$/.test(address)

export let key = (address: string): 'email' | 'phone' =>
  texted(canon(address)) ? 'phone' : 'email'

export let bury = (eid: string): Bundle => ({ entity: { eid }, tombstone: {} })

// When the letter went out. `expires` is the code's death and LIFE is fixed,
// so a row carries its own send time without a second property.
let when = (r: Signin) => Date.parse(r.signin.expires) - LIFE

// Whether a row still counts toward its hour, at `now`.
export let standing = (now: number): (r: Signin) => boolean => (r: Signin) =>
  when(r) > now - WINDOW

/** The filter line that reads every row an address's codes left. */
export let signinLine = (address: string): Built =>
  line`.signin.${key(address)}=${canon(address)}`

/** The filter line that reads every row a visitor's asks left (`visitor`),
 * whatever address they were for. */
export let sentFrom = (from: string): Built => line`.signin.from=${from}`

/**
 * What asking for a code writes, decided over every row the address holds
 * and every row its visitor's asks left (`sent`, read by `sentFrom`) where
 * they are kept (signin-graph.ts), in the transaction that writes the
 * new code: the rows fallen out of the hour buried, and the new row unless
 * the address has had its SENDS letters this hour, or the visitor
 * NETWORK_SENDS whose codes nobody spent.
 *
 * ```ts
 * import { asked, LIFE } from './signin-rules.ts'
 * import { assertEquals } from '@std/assert'
 * let row = (eid: string, sent: number) => ({
 *   entity: { eid },
 *   signin: { email: 'a@b.c', code: 'x', tries: 0,
 *     expires: new Date(sent + LIFE).toISOString() },
 * })
 * let now = Date.parse('2026-11-07T12:00:00Z')
 * let ask = { entity: { eid: 'new' }, signin: { email: 'a@b.c' } }
 * assertEquals(asked(ask, [row('old', now - 2 * 3600_000)], now), [
 *   { entity: { eid: 'old' }, tombstone: {} },
 *   ask,
 * ])
 * let full = ['a', 'b', 'c'].map((eid) => row(eid, now - 60_000))
 * assertEquals(asked(ask, full, now), [])
 * let sent = Array.from({ length: 60 }, (_, i) => row(`s${i}`, now - 60_000))
 * assertEquals(asked(ask, [], now, sent), [])
 * ```
 */
export let asked = (
  ask: Bundle,
  rows: Signin[],
  now: number,
  sent: Signin[] = [],
): Bundle[] => {
  let stale = [
    ...new Map([...rows, ...sent].map((r) => [r.entity.eid, r])).values(),
  ].filter((r) => !standing(now)(r)).map((r) => bury(r.entity.eid))
  let live = rows.filter(standing(now))
  let scope = ask.signin as Signin['signin']
  let own = live.filter(({ signin: r }) =>
    r.browser == scope.browser && r.person == scope.person &&
    r.space == scope.space
  )
  let limit = scope.email ? ADDRESS_SENDS : SENDS
  return own.length >= SENDS || live.length >= limit ||
      sent.filter(standing(now)).length >= NETWORK_SENDS
    ? stale
    : [...stale, ask]
}

/**
 * What a guess at an address's codes writes, decided over every row the
 * address holds, in the transaction that writes it: a try off every open
 * code, or, when the guess is one of them, every row buried. A guess costs a
 * try on every open code, so five guesses is five however many letters are
 * in the inbox; a row out of tries opens nothing and stays as the record.
 * Each count is guarded on the reading it was taken from (`$was`).
 *
 * ```ts
 * import { guessed, TRIES } from './signin-rules.ts'
 * import { assertEquals } from '@std/assert'
 * let now = Date.parse('2026-11-07T12:00:00Z')
 * let row = (eid: string, code: string, tries = 0) => ({
 *   entity: { eid },
 *   signin: { email: 'a@b.c', code, tries,
 *     expires: new Date(now + 60_000).toISOString() },
 * })
 * assertEquals(guessed([row('a', 'right')], 'right', now).writes, [
 *   { entity: { eid: 'a' }, tombstone: {} },
 * ])
 * let [wrong] = guessed([row('a', 'right')], 'wrong', now).writes
 * assertEquals(wrong.signin, { tries: 1 })
 * assertEquals(guessed([row('a', 'right', TRIES)], 'right', now).writes, [])
 * ```
 */
export let guessed = (
  rows: Signin[],
  want: string,
  now: number,
): { writes: Bundle[]; matches: Signin[] } => {
  let live = rows.filter((r) => open(r, now))
  let matches = live.filter((r) => r.signin.code == want)
  let writes: Bundle[] = matches.length
    ? rows.map((r) => bury(r.entity.eid))
    : live.map((r) => ({
      entity: { eid: r.entity.eid },
      signin: { tries: (r.signin.tries ?? 0) + 1 },
      $was: { signin: { tries: counted(r.signin.tries) } },
    }))
  return { writes, matches }
}

/** A typed code that matched none of an address's open codes, kept for the
 * hour (`barred`). */
export type Miss = {
  entity: { eid: string }
  signin_miss: { email?: string; phone?: string; browser?: string; at: string }
}

/** The filter line that reads every wrong guess an address holds. */
export let missLine = (address: string): Built =>
  line`.signin_miss.${key(address)}=${canon(address)}`

/** The filter line that reads every wrong guess typed from a visitor's
 * network (`visitor`), whatever address it was typed for. */
export let missesFrom = (from: string): Built => line`.signin_miss.from=${from}`

/**
 * Whether a typed guess from this browser is compared at all, given the
 * address's wrong guesses and those typed from this network (`here`, read by
 * `missesFrom`). A network that has typed NETWORK_MISSES wrong in the hour,
 * across every address, gets no more: that count is the stranger's own and
 * nobody else can spend it. Wrong guesses are also counted per address,
 * whichever browser typed them, since a new browser is free to make and each
 * one's codes have tries of their own. Once TRIES of them are spent in the
 * hour, a browser that guessed wrong there gets no more, and a browser that
 * has not still gets one: the person holding the letter or the text types it
 * once, whatever a stranger burned (T-781).
 *
 * ```ts
 * import { barred, NETWORK_MISSES, TRIES } from './signin-rules.ts'
 * import { assert, assertFalse } from '@std/assert'
 * let now = Date.parse('2026-11-07T12:00:00Z')
 * let miss = (browser: string, ago = 60_000) => ({
 *   entity: { eid: crypto.randomUUID() },
 *   signin_miss: { email: 'a@b.c', browser,
 *     at: new Date(now - ago).toISOString() },
 * })
 * let spent = Array.from({ length: TRIES }, () => miss('stranger'))
 * assert(barred(spent, [], 'stranger', now))
 * assertFalse(barred(spent, [], 'person', now))
 * assertFalse(barred(spent.slice(1), [], 'stranger', now))
 * assertFalse(barred(spent.map(() => miss('stranger', 2 * 3600_000)), [],
 *   'stranger', now))
 * let spray = Array.from({ length: NETWORK_MISSES }, () => miss('stranger'))
 * assert(barred([], spray, 'another', now))
 * assertFalse(barred([], spray.slice(1), 'another', now))
 * ```
 */
export let barred = (
  misses: Miss[],
  here: Miss[],
  browser: string | undefined,
  now: number,
): boolean => {
  if (here.filter(missing(now)).length >= NETWORK_MISSES) return true
  let hour = misses.filter(missing(now))
  return hour.length >= TRIES &&
    hour.some((m) => m.signin_miss.browser == browser)
}

/** What a typed guess that compared and opened nothing writes beside its
 * tries: the miss, kept with the network it was typed from (`from`), and the
 * burial of the misses fallen out of the hour, the address's and the
 * network's (`here`). A guess that opened buries this browser's own misses
 * at the address instead. */
export let missed = (
  { misses, here }: { misses: Miss[]; here: Miss[] },
  address: string,
  { browser, from }: { browser?: string; from?: string },
  now: number,
  opened: boolean,
): Bundle[] => [
  ...[...new Map([...misses, ...here].map((m) => [m.entity.eid, m])).values()]
    .filter((m) =>
      !missing(now)(m) ||
      (opened && misses.includes(m) && m.signin_miss.browser == browser)
    )
    .map((m) => bury(m.entity.eid)),
  ...opened ? [] : [{
    entity: { eid: uuid() },
    signin_miss: {
      [key(address)]: canon(address),
      ...(browser ? { browser } : {}),
      ...(from ? { from } : {}),
      at: new Date(now).toISOString(),
    },
  }],
]

// Whether a miss still counts toward its hour, at `now`.
let missing = (now: number) => (m: Miss) =>
  Date.parse(m.signin_miss.at) > now - WINDOW

let open = (r: Signin, now: number) =>
  Date.parse(r.signin.expires) > now && (r.signin.tries ?? 0) < TRIES

/** How a guess arrives: `newcomer` is who this browser is signed in as, whose
 * build the person signing in is handed when they are a newcomer (newcomer.ts
 * `keep`), and `via` is how they proved the address: a code typed, a
 * letter's link followed (link.ts), or a provider vouching for it (oidc.ts). */
export type Arrival = {
  browser?: string
  session?: SessionSeed
  newcomer?: string
  via?: Via
  person?: string
  space?: string
  /** A code issued before app sign-ins were scoped can still sign in locally. */
  legacy?: boolean
  source?: string
  arrived?: SignupArrival
  /** The visitor typing it (`visitor`), whose wrong guesses are counted
   * across every address (`barred`). */
  from?: string
  /** An app's sign-in: it mints no space (T-9173). */
  app?: boolean
}

export type Via = 'code' | 'link' | 'passkey' | SigninProvider

export type Person = PersonName & {
  entity: { eid: string }
  signed_in?: { at?: string; via?: Via; first?: string }
  arrived?: SignupArrival
}

/**
 * A person's sign-in stamp at `at`, given the one they wore: when and how
 * they got in, and, the first time, `first` beside it. A stamp merges onto
 * the one it follows, so `first` stays the first sign-in's, and a stamp that
 * writes it is how the write that signs somebody in says it was their first.
 *
 * ```ts
 * import { stamped } from './signin-rules.ts'
 * import { assertEquals } from '@std/assert'
 * let at = '2026-11-07T12:00:00.000Z'
 * assertEquals(stamped(undefined, at, 'code'), { at, via: 'code', first: at })
 * assertEquals(stamped({ at: '2026-01-01' }, at, 'link'), { at, via: 'link' })
 * ```
 */
export let stamped = (
  before: Person['signed_in'],
  at: string,
  via: Via,
): NonNullable<Person['signed_in']> =>
  before ? { at, via } : { at, via, first: at }

/** Who an email address signs in: the person whose `email{address}` it is, or
 * who proved it before another took its place (`signin_email`). */
export let emailLine = (typed: string): Built => {
  let address = canon(typed)
  return line`.person&(.email.address=${address}|.key.of<-${
    keyEid('signin_email', address)
  })`
}

/** The filter line that reads the person an address signs in, what they are
 * called, and when they last got in. The address is one operand: a local
 * part may hold `|`, `&` or `=`, as mail allows, and bare it would be query
 * text naming someone else. */
export let personLine = (typed: string, arrived = false): Built => {
  let address = canon(typed)
  let person = texted(address)
    ? line`.person&.phone.number=${address}&?doc&?person_name&?signed_in`
    : line`${sub(emailLine(address))}&?doc&?person_name&?signed_in`
  return arrived ? line`${sub(person)}&?arrived` : person
}

/** The fallback shown for an email address. Phone sign-in supplies no name. */
export let called = (address: string): string | undefined =>
  texted(address) ? undefined : fallbackName(address)

// The person behind an address, minted on first sight. `email` is a facet any
// entity may wear (the mail plugin's address book), so a person is `person` +
// `email` (or `phone`, for a number) + a `doc` titled with what to call them,
// once someone supplies a name or they sign in and need a fallback title.

/**
 * Who arrives at an address, as the one bundle that has them: the person
 * `found` wearing it, named `name` if nobody has; else the person at `eid`
 * minted wearing it. A bundle naming nothing but its eid writes nothing.
 * A sign-in decides it inside the guess that opens (signin-graph.ts
 * `arrival`), and a newcomer's browser asking is handed what the newcomer
 * built after it (@yaks/directory/newcomer `keep`).
 *
 * ```ts
 * import { arriving } from './signin-rules.ts'
 * import { assertEquals } from '@std/assert'
 * let dana = { entity: { eid: 'p1' }, doc: { title: 'Dana' } }
 * assertEquals(arriving('dana@b.c', 'dana', dana), { entity: { eid: 'p1' } })
 * assertEquals(arriving('Dana@b.c', 'dana', undefined, 'p2'), {
 *   entity: { eid: 'p2' },
 *   doc: { title: 'dana' },
 *   person_name: { source: 'invite' },
 *   person: {},
 *   email: { address: 'dana@b.c' },
 * })
 * ```
 */
export let arriving = (
  address: string,
  name?: string,
  found?: Person,
  eid = '$who',
  source: NameSource = 'invite',
): Bundle => {
  let at = canon(address)
  let email = texted(at) ? undefined : at
  let patch = source == 'fallback' && !email
    ? {}
    : personNamePatch(found ?? {}, name, source, email)
  if (found) {
    return {
      entity: { eid: found.entity.eid },
      ...patch,
    }
  }
  return {
    entity: { eid },
    ...patch,
    person: {},
    ...texted(at) ? { phone: { number: at } } : { email: { address: at } },
  }
}
