/**
 * Passkeys on yaks.app (@yaks/passkey): a person adds one from their Profile
 * once they are signed in, any way, and from then on signs in with it alone,
 * from the sign-in card's button or the address field's autofill.
 *
 * Each ceremony is two posts. The first answers the options and keeps their
 * challenge in a sealed cookie for five minutes, beside whom a new passkey is
 * for; the second hands back what the browser answered, checked against
 * that challenge and spent with it. A passkey is kept in the directory as
 * `passkey{person, credential, key, alg, signs, agent, used}`, its eid
 * derived from its credential id, so whichever passkey a browser offers is
 * found by its id alone.
 *
 * The routes are the identity door's (workers/yak identity.ts); what they do
 * is here, over a store and the deploy's host.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { type Line, line } from '@yaks/query'
import {
  asserted,
  challenge,
  creation,
  enrolled,
  type Passkey,
  PasskeyError,
  type Relying,
  request,
} from '@yaks/passkey'
import { apex, type Host, url } from '@yaks/platform/host'
import { cookieValue } from '@yaks/platform/cookie'
import { opened, seal } from '@yaks/platform/seal'
import { PASSKEY } from '@yaks/platform/routes'

/** The two reads and a write passkeys take of the directory. */
export type Store = {
  query: (line: Line) => Promise<Bundle[]>
  apply: (bundles: Bundle[]) => Promise<unknown>
}

/** A passkey as kept, with its row's eid and what names it. */
export type Kept = Passkey & {
  eid: string
  person: string
  agent?: string
  used?: string
  /** when it was added, where its row was read with its stamp */
  made?: string
}

/** yaks.app as the relying party: passkeys are made for the apex domain and
 * used on its pages. */
export let relying = (env: Host): Relying => ({
  id: apex(env).split(':')[0],
  name: 'yaks.app',
  origin: url(env),
})

let COOKIE = 'yak_passkey'
let AGE = 300

type Held = { challenge: string; until: number; person?: string }

let cookie = (value: string, age = AGE) =>
  `${COOKIE}=${value}; Path=${PASSKEY}; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`

/** The cookie that forgets a ceremony once its answer came back. */
export let spent: string = cookie('', 0)

// The options a ceremony starts with, and the cookie holding its challenge.
let started = async (
  secret: string,
  make: (challenge: string) => object,
  person?: string,
) => {
  let c = challenge()
  let held: Held = {
    challenge: c,
    until: Date.now() + AGE * 1000,
    ...person ? { person } : {},
  }
  return Response.json(make(c), {
    headers: {
      'set-cookie': cookie(await seal('passkey', held, secret)),
      'cache-control': 'no-store',
    },
  })
}

// The ceremony this browser started, while it stands.
let held = async (req: Request, secret: string) => {
  let sealed = cookieValue(req.headers.get('cookie'), COOKIE)
  let h = sealed ? await opened<Held>('passkey', sealed, secret) : null
  return h && h.until > Date.now() ? h : null
}

let rowsOf = (rows: Bundle[]): Kept[] =>
  rows.flatMap((r) => {
    let p = r.passkey as Omit<Kept, 'eid'> | undefined
    let made = (r.created as { at?: string } | undefined)?.at
    return p
      ? [{
        ...p,
        signs: p.signs ?? 0,
        eid: r.entity.eid,
        ...made ? { made } : {},
      }]
      : []
  })

/** The passkeys `person` holds, newest use first. */
export let passkeysOf = async (
  store: Pick<Store, 'query'>,
  person: string,
): Promise<Kept[]> =>
  rowsOf(await store.query(line`.passkey.person=${person}`))
    .sort((a, b) => (b.used ?? '').localeCompare(a.used ?? ''))

/** The options that sign in with any passkey made here. */
export let signInOptions = (env: Host, secret: string): Promise<Response> =>
  started(secret, (c) => request(relying(env), c))

/** The options that make `person` a passkey, named in the browser's list as
 * `user` says (their address, and what they are called), on none of the
 * authenticators already holding one of theirs. */
export let addOptions = async (
  env: Host,
  secret: string,
  store: Pick<Store, 'query'>,
  person: string,
  user: { name: string; displayName?: string },
): Promise<Response> => {
  let theirs = await passkeysOf(store, person)
  return started(
    secret,
    (c) =>
      creation(
        relying(env),
        { id: person, ...user },
        c,
        theirs.map((k) => k.credential),
      ),
    person,
  )
}

/** Why a passkey signed nobody in, said to the person. */
export let NOT_SIGNED_IN =
  "That passkey didn't sign you in. Try again, or get a code by email."
export let UNKNOWN =
  "That passkey isn't on a yaks.app account any more. Sign in with a code, then add it again from your profile."
export let NOT_ADDED = "The passkey wasn't added. Try again."

let parsed = <T>(said: string): T | null => {
  try {
    return JSON.parse(said) as T
  } catch {
    return null
  }
}

/** The passkey whose answer `said` signs `challenge`, as it stood before, its
 * counter and last use now kept; or why it proves nobody. */
export let proved = async (
  env: Host,
  store: Store,
  said: string,
  challenge: string,
  now: number = Date.now(),
): Promise<{ kept: Kept } | { why: string }> => {
  let answer = parsed<Parameters<typeof asserted>[0]>(said)
  if (!answer?.id) return { why: NOT_SIGNED_IN }
  let [kept] = rowsOf(
    await store.query(
      line`.passkey.credential=${String(answer.id)}&?created`,
    ),
  )
  if (!kept) return { why: UNKNOWN }
  try {
    let signs = await asserted(answer, kept, relying(env), challenge)
    await store.apply([{
      entity: { eid: kept.eid },
      passkey: { signs, used: new Date(now).toISOString() },
    }])
    return { kept }
  } catch (e) {
    if (e instanceof PasskeyError) return { why: NOT_SIGNED_IN }
    throw e
  }
}

/** Whom the passkey answer `said` signs in, its counter and last use kept;
 * or why it signs in nobody. */
export let signedIn = async (
  env: Host,
  secret: string,
  store: Store,
  req: Request,
  said: string,
): Promise<{ person: string } | { why: string }> => {
  let h = await held(req, secret)
  if (!h || h.person) return { why: NOT_SIGNED_IN }
  let one = await proved(env, store, said, h.challenge)
  return 'kept' in one ? { person: one.kept.person } : one
}

/** The write that keeps `made` as `person`'s new passkey. It only ever
 * makes the row, never writes over one: a credential id already kept, for
 * anyone, refuses the write with `Stale` as it lands, concurrent enrollments
 * too, and leaves the kept row as it was (WebAuthn L3 §7.1). */
export let enrollment = (
  made: Passkey,
  person: string,
  agent?: string,
): Bundle => ({
  entity: { eid: '$passkey' },
  passkey: { ...made, person, ...agent ? { agent } : {} },
  $was: { passkey: { '': null } },
})

/** Keep the new passkey `said` answers for `person`, made in the browser
 * `agent` names; null once kept, else why not. A credential id already kept
 * is not added, with the same answer whoever holds it. */
export let added = async (
  env: Host,
  secret: string,
  store: Store,
  req: Request,
  person: string,
  said: string,
  agent: string,
): Promise<string | null> => {
  let h = await held(req, secret)
  let answer = parsed<Parameters<typeof enrolled>[0]>(said)
  if (!h || h.person != person || !answer) return NOT_ADDED
  try {
    let made = await enrolled(answer, relying(env), h.challenge)
    await store.apply([enrollment(made, person, agent)])
    return null
  } catch (e) {
    if (e instanceof PasskeyError || e instanceof Stale) return NOT_ADDED
    throw e
  }
}

/** Remove `person`'s passkey at `eid`; anybody else's is left alone. */
export let removed = async (
  store: Store,
  person: string,
  eid: string,
): Promise<void> => {
  let [row] = await store.query(
    line`.entity.eid=${eid}&.passkey.person=${person}`,
  )
  if (row) await store.apply([{ entity: { eid }, $delete: true }])
}
