import {
  type Arrival,
  arriving,
  bury,
  canon,
  key,
  LIFE,
  type Person,
  personLine,
  sentFrom,
  type Signin,
  standing,
  type Via,
} from '@yaks/platform/signin-rules'
// A sign-in code's whole life (D-32318 §Auth), over the meta store and
// nothing else: ask for one, spend it, and find or mint the person behind the
// address. An address is where a code goes: an email address, mailed, or a US
// mobile number in E.164 form (@yaks/phone/mobile `mobile`), texted (T-136826). A
// row and a person are keyed by whichever it is, `signin{email}` or
// `signin{phone}` and `email{address}` or `phone{number}`. Every write is a bundle through `/apply` — `{entity, ...comps}`,
// the read shape written back — under the kernel flag, because a `signin` is
// wholly server-stamped and no client may author one.
//
// What is stored is never the code. `mac` keys HMAC-SHA256 with the session
// secret over `<address>:<code>`, so a row read out of the store cannot be
// brute-forced back to the digits, and a row whose email was edited stops
// matching its own code: the address is inside the mac, not beside it.
// A code is looked up by its address and compared, so a wrong guess still
// finds the row it is guessing at and spends one of its `tries`; a lookup by
// digest would leave brute force uncounted.
//
// Asking is unauthenticated, so the ceiling is here rather than at the door
// (T-33020): `mint` is the only way a `signin` row is ever written — the
// component is wholly server-stamped and only the kernel flag opens the store
// to it — so a limit here holds for every way in, and it is this platform's
// auth policy, not something the shared graph kernel should carry. What the
// door does with a refusal is the door's: it answers exactly what an accepted
// ask answers and mails nothing, because a visible refusal would say whether
// an address had been asked for.
import { type Line } from '@yaks/query'
import { type Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'

import { KERNEL, type Meta } from '@yaks/platform/meta'
import { minted } from '@yaks/platform/page-wire'
import { secretKey } from '@yaks/secrets/signed'

import { network } from '@yaks/workerd/rate'
import { type NameSource, nameVersion } from '@yaks/platform/named'
import { type Host, signupAddress } from '@yaks/platform/host'
import type { Letter } from './mail.ts'
import type { SessionSeed } from './browser-sessions.ts'

// Five texted codes an hour from any one visitor. A text costs us and lands on
// a stranger's phone, and the form texts whatever number is typed into it, so
// a loop walking numbers (SMS pumping) is held per number by SENDS and per
// visitor here. The door's per-minute ceiling (@yaks/workerd/rate `SIGNIN_RATE`) would
// still let one visitor text thousands of numbers a day.
export let VISITS = 5

/** What giving a number on the sign-in card agrees to, said beside the box
 * (pages.ts `askEmail`) word for word as the toll-free verification was filed
 * (T-138775), Terms and Privacy after it: the code alone. Texts from the
 * Operator wait for the consent its own page or a sign-up text gives. */
export let CODE_NOTE =
  "We'll text a sign-in code to this number. Msg & data rates may apply. Reply STOP to opt out, HELP for help."

/** The text a code goes out in. With no app named it is the sample the
 * toll-free verification was filed with (T-138775). For an app's sign-in the
 * app's name follows the brand, `yaks.app: your <App> sign-in code is …`, and
 * the brand still leads with STOP and HELP after it. iOS offers a texted code
 * on the card's `one-time-code` box by itself. */
export let codeText = (code: string, shop?: string) =>
  `yaks.app: your ${
    shop ? `${shop} ` : ''
  }sign-in code is ${code}. It expires in 10 minutes. Reply STOP to opt out, HELP for help.`

// What the Operator says to someone it has not met and to someone who already
// has a space (identity.ts `met`): the one letter's only difference.
export let GREETING = {
  new: {
    hi: "Hi, I'm your Operator, the AI assistant on yaks.app.",
    reply: "Or just reply to this email, and tell me what you'd like to " +
      "make. I'll set up your space and help you get going: installing " +
      'yak, adding yaks.app to Claude or ChatGPT, and putting your first ' +
      'app live.',
  },
  back: {
    hi: "Hi, it's your Operator at yaks.app. Welcome back.",
    reply: "Or just reply to this email, and tell me what you'd like to " +
      "make or change next. I'll pick it up in your space.",
  },
}

/**
 * The letter a code goes out in, the Operator's from wherever it was asked
 * for: the code in the subject and first, then the one click that spends it
 * (link.ts), then an invitation to reply. A reply goes to the sign-up
 * address, which signs its sender up, or finds them, and hands the reply to
 * their Operator (inbox.ts `signingUp`).
 */
export let codeLetter = (
  to: string,
  code: string,
  link: string,
  met: keyof typeof GREETING = 'new',
  env: Host = {},
): Letter => ({
  to,
  subject: `${code} is your yaks.app code`,
  name: 'yaks.app Operator',
  replyTo: signupAddress(env),
  body: `${GREETING[met].hi}\n\n` +
    `Your sign-in code is ${code}.\n\n` +
    `Or sign in with one click: ${link}\n\n` +
    `${GREETING[met].reply}\n\n` +
    'The code and the link last ten minutes. If you did not ask for this, ' +
    'nothing has happened and you can ignore it.\n\n' +
    'Your Operator at yaks.app',
})

/**
 * The letter a code goes out in when it was asked for to use one shop, from
 * an assistant or its own domain (identity.ts `appNamed`): the shop's, naming
 * it, the way the card did (signin-pages.ts `askEmail`). Its customer came to
 * buy, so there is no Operator and no invitation to build, and a reply is no
 * sign-up.
 */
export let shopLetter = (
  to: string,
  code: string,
  link: string,
  shop: string,
): Letter => ({
  to,
  subject: `${code} is your ${shop} sign-in code`,
  name: shop,
  body: `Your code to sign in to ${shop} is ${code}.\n\n` +
    `Or sign in with one click: ${link}\n\n` +
    'The code and the link last ten minutes. If you did not ask for this, ' +
    'nothing has happened and you can ignore it.\n\n' +
    `${shop}, on yaks.app`,
})

// The property an address is kept under, on a `signin` and on a person.
let hex = (b: ArrayBuffer) => new Uint8Array(b).toHex()

let enc = new TextEncoder()

export let mac = async (address: string, code: string, secret: string) =>
  hex(
    await crypto.subtle.sign(
      'HMAC',
      await secretKey(secret),
      enc.encode(`${canon(address)}:${code}`),
    ),
  )

let digits = () =>
  String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000)
    .padStart(6, '0')

let apply = (store: Meta, bundles: Bundle[]) => store.apply(bundles, KERNEL)

// The whole entity goes, not just the component: a sign-in leaves nothing
// behind. `tombstone` is the bundle's word for death (T-32429), so this
// is one more bundle like every other write here.
let forget = (store: Meta, eids: string[]) =>
  eids.length ? apply(store, eids.map(bury)) : Promise.resolve(null)

// Every row ever written for an address, newest first. A row outlives the code
// it carried: dead, it is the record that the letter went out, and that record
// is what the ceiling counts.
let signins = async (store: Meta, filter: Line) =>
  ((await store.query(filter))
    .filter((r) => r.signin) as unknown as Signin[])
    .sort((a, b) => Date.parse(b.signin.expires) - Date.parse(a.signin.expires))

// The rows that still count, the rest swept: nothing else sweeps them.
let recent = async (store: Meta, all: Signin[]) => {
  let now = Date.now()
  await forget(
    store,
    all.filter((r) => !standing(now)(r)).map((r) => r.entity.eid),
  )
  return all.filter(standing(now))
}

/**
 * Who is asking, as a row may keep it: the address a request came from (@yaks/workerd/rate
 * `source`), under the session secret so a row read out of the store names no
 * one. An IPv6 address counts by its network (@yaks/workerd/rate `network`),
 * which one subscriber can hold whole and walk. Empty for a request from
 * inside, which is never counted.
 */
export let visitor = async (secret: string, source: string) =>
  source
    ? hex(
      await crypto.subtle.sign(
        'HMAC',
        await secretKey(secret),
        enc.encode(`visitor:${network(source)}`),
      ),
    )
    : ''

/** Whether this visitor may have another code texted this hour (VISITS). */
export let mayText = async (store: Meta, from: string) =>
  !from ||
  (await recent(store, await signins(store, sentFrom(from))))
      .filter((r) => r.signin.phone).length < VISITS

// A code still worth typing: not expired, and not already out of guesses.

// Mint a code for an address and return it for the mail or text seam to
// carry, or null when this address has had its letters for the hour: nothing
// minted, nothing to send. Codes already standing are left standing: the
// store keeps a mac and not the digits, so a second ask cannot re-send the
// first letter's code, and letting the first one live is what a slow letter
// needs. `from` is the visitor (`visitor`), kept on the code so `asked`
// and `mayText` can count it.
//
// One trip: the store reads the address's rows and decides in the write's
// own transaction (`asked`), so asks sent at once cannot all pass the
// ceiling, and the answer says whether the row was written.
export type SigninScope = { person?: string; space?: string; browser?: string }

export let mint = async (
  store: Meta,
  secret: string,
  address: string,
  from = '',
  scope?: SigninScope,
) => {
  let ask = drawn()
  return await lodge(store, secret, address, ask, from, scope) ? ask.code : null
}

/** A code about to be asked for: its digits and when it dies, drawn before
 * the write that keeps it, so the code card answers without waiting on
 * that write. */
export type Ask = { code: string; expires: string }

export let drawn = (now = Date.now()): Ask => ({
  code: digits(),
  expires: new Date(now + LIFE).toISOString(),
})

/** Lodge an ask (`mint`): the row's eid, or null when the address has had its
 * letters for the hour and nothing was written. */
export let lodge = async (
  store: Meta,
  secret: string,
  address: string,
  ask: Ask,
  from = '',
  scope?: SigninScope & { letter?: string },
  letters: Bundle[] = [],
): Promise<string | null> => {
  let code = {
    entity: { eid: '$code' },
    signin: {
      [key(address)]: canon(address),
      ...(from ? { from } : {}),
      ...scope,
      code: await mac(address, ask.code, secret),
      expires: ask.expires,
      tries: 0,
    },
  }
  if (!letters.length) return minted(await apply(store, [code])).$code ?? null
  try {
    return minted(await apply(store, [{ ...code, $signinMail: { letters } }]))
      .$code ?? null
  } catch (error) {
    // A directory still on the previous release refused before applying.
    if (
      !(error instanceof Error) ||
      error.message != 'unknown request: $signinMail'
    ) {
      throw error
    }
    let kept = minted(await apply(store, [code])).$code ?? null
    if (kept) await apply(store, letters)
    return kept
  }
}

// A typed code spends this browser's codes for the address, and is held to
// the address's wrong guesses (`barred`). An emailed link spends its own code
// from any browser. Scoped contact codes sign nobody in.
//
// The try is taken before the guess is compared, in the store's own
// transaction, and each count on the precondition that it is still the count
// it was read at (`$was`, @yaks/graph guard.ts). Read, compare, then write
// was two steps, so forty guesses sent at once all read the same count, all
// ran, and the right code still opened (T-37875). Now the read and the write
// are one transaction, and a guess whose count moved is asked again.
export let spend = async (
  store: Meta,
  secret: string,
  address: string,
  code: string,
  opts: Arrival = {},
) => guess(store, address, await mac(address, code, secret), opts)

/** Who a code signed in, whether it is the first time they ever got in,
 * which is when where they came from is kept (arrivals.ts `welcomed`), and the
 * space marked their own, where they land, when they have one (directory.ts `own`). */
export type Arrived = {
  /** This browser has guest attribution for the landing to claim. */
  claim?: boolean
  session?: SessionSeed
  person: string
  first: boolean
  recorded?: boolean
  contact?: boolean
  own?: { eid: string; slug: string }
}

/** Spend a prepared code digest: one trip, which the store answers with the
 * address's rows buried when it opened (`guessed`), and the person signing
 * in, found or minted (`arriving`) and stamped as signed in (`stamped`), at
 * `$who`, beside their own space as it stands (@yaks/platform/signin-graph
 * `landing`); or null when the code did not open. */
export let guess = async (
  store: Meta,
  address: string,
  want: string,
  {
    newcomer,
    via = 'code',
    person,
    space,
    source,
    session,
    browser,
    from,
    arrived,
    app,
  }: Arrival = {},
): Promise<Arrived | null> => {
  for (;;) {
    try {
      let applied = await apply(store, [{
        entity: { eid: '$who' },
        $guess: {
          [key(address)]: canon(address),
          code: want,
          via,
          ...(newcomer ? { newcomer } : {}),
          ...(person ? { person, space, source } : {}),
          ...(session ? { session } : {}),
          ...(browser ? { browser } : {}),
          ...(from ? { from } : {}),
          ...(arrived ? { arrived } : {}),
          ...(app ? { app } : {}),
        },
      }])
      return arrivedIn(applied, session, person)
    } catch (e) {
      if (e instanceof Stale) continue
      throw e
    }
  }
}

/** Sign in whoever wears an email address another provider vouched for
 * (oidc.ts): the person found or minted, stamped and landed exactly as a
 * code that opened would have them (@yaks/platform/signin-graph `$arrive`), with
 * no code to spend. Only trusted code proves an address this way. */
export let arrive = async (
  store: Meta,
  address: string,
  via: Via,
  { newcomer, session, browser, name, app }: Arrival & { name?: string } = {},
): Promise<Arrived> => {
  let applied = await apply(store, [{
    entity: { eid: '$who' },
    $arrive: {
      email: canon(address),
      via,
      ...(name ? { name } : {}),
      ...(newcomer ? { newcomer } : {}),
      ...(session ? { session } : {}),
      ...(browser ? { browser } : {}),
      ...(app ? { app } : {}),
    },
  }])
  let arrived = arrivedIn(applied, session)
  if (!arrived) throw new Error('the directory signed nobody in')
  return arrived
}

// Who a sign-in's write answered with, at `$who`, or null when it signed in
// nobody: a guess that did not open.
let arrivedIn = (
  applied: Bundle[],
  session?: SessionSeed,
  person?: string,
): Arrived | null => {
  let who = applied.find((b) => b.$alias == '$who')
  if (!who) return null
  let signed = who.signed_in as Person['signed_in']
  let own = applied.find((b) => b.space)
  return {
    person: who.entity.eid,
    first: !!signed?.first,
    ...(who.arrived ? { recorded: true } : {}),
    ...session ? { claim: applied.some((b) => b.browser) } : {},
    ...(session &&
        applied.some((b) => b.entity.eid == session.eid && b.browser_session)
      ? { session }
      : {}),
    ...(person ? { contact: applied.some((b) => b.$alias == '$welcome') } : {}),
    ...own
      ? {
        own: {
          eid: own.entity.eid,
          slug: (own.space as { slug: string }).slug,
        },
      }
      : {},
  }
}

let personAt = async (store: Meta, typed: string) =>
  (await store.query(personLine(typed)))[0] as Person | undefined

// Whether a bundle writes anything beside naming its entity.
let writes = (b: Bundle) => Object.keys(b).some((k) => k != 'entity')

// `addressee` reads who that is and says what a batch must write to have
// them: nothing, a name, or the person minted under `$who`, so a caller can
// write them beside rows that name them (member_add's invitation), in one
// batch. `personOf` writes it alone. An eid the batch mints is a `$alias`, and
// the reply says what it became: a bundle names an existing entity by eid, so
// a client cannot hand the store a uuid it invented (D-23827).
export let addressee = async (
  store: Meta,
  address: string,
  name?: string,
  source?: NameSource,
) => {
  let found = await personAt(store, address)
  let who = arriving(address, name, found, undefined, source)
  if (found && who.doc) who.$was = nameVersion(found)
  return {
    eid: who.entity.eid,
    fresh: !found,
    write: writes(who) ? [who] : [],
  }
}

export let personOf = async (
  store: Meta,
  address: string,
  name?: string,
  source?: NameSource,
) => {
  for (;;) {
    let who = await addressee(store, address, name, source)
    if (!who.write.length) return who.eid
    try {
      let applied = await apply(store, who.write)
      if (!who.fresh) return who.eid
      let eid = minted(applied).$who
      if (!eid) throw new Error('the meta store minted no person')
      return eid
    } catch (e) {
      if (!(e instanceof Stale)) throw e
    }
  }
}

export {
  ADDRESS_SENDS,
  type Arrival,
  arriving,
  asked,
  barred,
  called,
  canon,
  guessed,
  LIFE,
  type Miss,
  missed,
  missesFrom,
  missLine,
  NETWORK_MISSES,
  NETWORK_SENDS,
  type Person,
  personLine,
  SENDS,
  sentFrom,
  type Signin,
  signinLine,
  stamped,
  texted,
  TRIES,
  type Via,
  WINDOW,
} from '@yaks/platform/signin-rules'
