// The sign-in LINK (T-34351): one click instead of six digits, and the
// standing link a directory reviewer is handed. The owner, 2026-09-05, asking
// for both at once: "probably add a (multi-use) magic link sign in. and give
// them the link in the application. we could use it also for users to login
// from email too" — OpenAI's app review refuses credentials that need a
// mailbox at all, and a person reading a letter on their phone should not have
// to retype anything.
//
// One mechanism carries both: a value sealed under the session secret
// (lib/token.ts) riding on `/login/link?t=`. Nothing here imports a Cloudflare
// name, so the contract holds in plain Deno (link_test.ts); identity.ts is
// where a pass becomes a session, at the same `landed` a spent code reaches.
// A standing link has a typed form too, its password (`password`): twenty
// digits the reviewer types into the code box after giving the account's
// address, for a directory whose review takes no link at all. OpenAI's, word
// for word: "should work immediately without MFA approval, email or SMS codes,
// magic links, or private-network access" (T-6162). It is derived from the
// row, never stored, so it lives and dies with its link.
//
// The two passes die differently, and that difference is the design:
//
//   Once      the link every code letter carries, and every link to our zone
//             in the Operator's texts (@yaks/operator/operator-texts `signingIn`). It
//             seals the address and the code, so it is that code said another
//             way — spending the link spends the code (signin.ts `spend`),
//             which makes it single use,
//             ten minutes old and counted against the same ceilings without a
//             ledger of its own. A person is not minted for it either, so
//             asking for a code still writes nothing about the address but the
//             row that already counted it. And a leaked store row still cannot
//             be turned into a link, because that store keeps a mac and never
//             the digits. Opening it spends nothing: the page is one button,
//             and the press spends it, so a preview fetch leaves it whole.
//   Standing  the link that signs one person in until an expiry its minter
//             set. It seals the person and a row id, and it is worth a session
//             and nothing more: what the holder may then do is their
//             membership, read at request time exactly as a cookie's is
//             (identity.ts `Props`). The row is what makes it revocable
//             (grants.ts `shelf`) — a sealed value nobody can forge is still
//             one nobody could end.
//
// What the code would have carried rides in the seal rather than beside it on
// the URL: an OAuth authorize request in flight, and the page the person was
// sent here from. Sealed, a leaked link cannot be re-aimed at a stranger's
// page, and identity.ts still judges both the way it judges the code form's.
//
// A forged pass fails its mac before any read. A letter's signed pass selects
// only its own code, so an old link spends none of another browser's tries.
import { opened, seal } from '@yaks/platform/seal'
import { type Row, type Rows, type Shelf, shelf } from './grants.ts'
import { line } from '@yaks/query'
import { onZone } from '@yaks/platform/routes'
import { LINK, PLATFORM } from '@yaks/platform/names'
import type { Host } from '@yaks/platform/host'
import type { Errand } from './signin-page.ts'
import { refuse } from '@yaks/tools/arguments'
import { secretKey } from '@yaks/secrets/signed'

// A standing link's life: what a minter gets by asking for nothing, and the
// most anyone may ask for. Thirty days is a review cycle; a year is the
// ceiling because a credential nobody remembers minting should not outlive the
// reason it existed.
export let DAYS = 30
export let MOST = 365

/** The letter's one click: the address and the code it was mailed beside. */
export type Once = {
  email: string
  code: string
  /** The code was issued for this space, rather than the whole account. */
  space?: string
  /** The authorize request in flight, whose consent card follows signing in. */
  q?: string
  /** Where they were headed when they were asked to sign in. */
  back?: string
  /** The app's or space's own page it was asked on, which signing in on
   * yaks.app hands them back to. */
  errand?: Errand
}

/** A standing link: whose it is, which row it needs, when it dies. */
export type Standing = Row

/** What a link carries. Exactly one half is ever set. */
export type Pass = { once?: Once; standing?: Standing }

/** Where the standing links are written down (grants.ts `shelf`). */
export let links = (
  kv: unknown,
  dir: Rows | null | undefined,
): Shelf<Standing> | null =>
  shelf<Standing>(kv, dir, {
    what: 'link',
    component: 'standing_link',
    mine: (person) => line`.standing_link.person=${person}&!cancelled`,
    said: () => ({}),
    of: (_, r) => r,
  })

export type Links = NonNullable<ReturnType<typeof links>>

/** The address a pass rides on. `at` is the host, which a probe moves. */
export let linkTo = (t: string, at = PLATFORM) =>
  `https://${at}${LINK}?t=${encodeURIComponent(t)}`

// A code just minted, sealed into what its one-click link carries.
let sealedOnce = (secret: string, once: Once) =>
  seal('link', { once } satisfies Pass, secret)

/** The one-click link for a code just minted, for the letter to carry. It is
 * always on yaks.app: an app's code can read any address under its own mount,
 * and the pass signs in a whole account. */
export let onceLink = async (
  secret: string,
  once: Once,
  at = PLATFORM,
): Promise<string> => linkTo(await sealedOnce(secret, once), at)

// A link as it sits in prose: `https://` up to a space or a quote, less the
// punctuation that ends the sentence around it.
let HREF = /https:\/\/[^\s<>"']*[^\s<>"'.,!?;:)\]]/g

/**
 * `text` with each of its links on our zone (./routes `onZone`) said as what
 * `to` makes of it, or as written where `to` makes nothing. Each link is asked
 * about once, in order.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { relink } from './link.ts'
 * assertEquals(
 *   await relink(
 *     'See https://yaks.app/ada. Or https://example.com/x, https://ada.yaks.app/',
 *     {},
 *     async (href) => `<${href}>`,
 *   ),
 *   'See <https://yaks.app/ada>. Or https://example.com/x, <https://ada.yaks.app/>',
 * )
 * ```
 */
export let relink = async (
  text: string,
  env: Host,
  to: (href: string) => Promise<string | null>,
): Promise<string> => {
  let said = new Map<string, string>()
  for (let href of new Set(text.match(HREF) ?? [])) {
    let as = onZone(href, env) && await to(href)
    if (as) said.set(href, as)
  }
  return text.replace(HREF, (href) => said.get(href) ?? href)
}

/**
 * A standing link, and the row that lets it be taken back. `days` is refused
 * rather than clamped (grants.ts `mint` takes the same line): a minter told
 * "90" and handed thirty would believe the answer it did not get.
 */
export let stand = async (
  secret: string,
  book: Links,
  want: { person: string; days?: number; host?: string },
  now: number = Date.now(),
): Promise<{ standing: Standing; url: string; password: string }> => {
  let days = want.days ?? DAYS
  if (!(days > 0) || days > MOST) {
    throw refuse('arguments', `days: more than 0 and at most ${MOST}`)
  }
  let standing: Standing = {
    id: crypto.randomUUID().replaceAll('-', '').slice(0, 12),
    person: want.person,
    exp: Math.floor(now / 1000) + Math.round(days * 86_400),
  }
  await book.keep(standing, now)
  return {
    standing,
    password: await password(secret, standing),
    url: linkTo(
      await seal('link', { standing } satisfies Pass, secret),
      want.host,
    ),
  }
}

/**
 * What a link says, or null for anything but a well-formed pass under this
 * secret. Nothing is spent here: who a pass names is settled by the caller —
 * a `once` against the code it carries (signin.ts `spend`), a `standing`
 * against {@link whose} — so a pass that fails there is refused without this
 * having to know either story.
 */
export let passOf = async (
  t: string,
  secret: string,
): Promise<Pass | null> => {
  let p = t ? await opened<Pass>('link', t, secret) : null
  if (!p) return null
  let { once, standing } = p
  if (
    once && typeof once.email == 'string' && typeof once.code == 'string'
  ) return { once }
  if (
    standing && typeof standing.person == 'string' &&
    typeof standing.id == 'string' && typeof standing.exp == 'number'
  ) return { standing }
  return null
}

/**
 * The person a standing link still names, or null: expired, revoked, or minted
 * where nothing could ever take it back.
 */
export let whose = async (
  standing: Standing,
  book: Links | null,
  now: number = Date.now(),
): Promise<string | null> =>
  book && standing.exp * 1000 > now &&
    await book.held(standing.person, standing.id)
    ? standing.person
    : null

// A password's twenty digits: 66 bits, which no door's rate lets anyone walk.
let DIGITS = 20

/**
 * A standing link's password, said in fours, as somebody copies it into a
 * form. The same link always says the same one, so it can be said again from
 * the row; nothing but this kernel's secret can say it at all.
 */
export let password = async (
  secret: string,
  { person, id }: Pick<Standing, 'person' | 'id'>,
): Promise<string> => {
  let mac = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      await secretKey(secret),
      new TextEncoder().encode(`password:${person}:${id}`),
    ),
  )
  let n = mac.slice(0, 12).reduce((n, b) => n << 8n | BigInt(b), 0n)
  return String(n % 10n ** BigInt(DIGITS)).padStart(DIGITS, '0')
    .match(/.{4}/g)!.join('-')
}

/** What somebody typed into the code box, as a password, or null when it is
 * not one: the six digits a letter carries are not. */
export let typedPassword = (code: string): string | null => {
  let bare = code.replace(/[\s-]/g, '')
  return bare.length == DIGITS && /^\d+$/.test(bare)
    ? bare.match(/.{4}/g)!.join('-')
    : null
}

/**
 * The person whose standing link `typed` is the password of, or null: none of
 * theirs, or one expired or revoked.
 */
export let opens = async (
  secret: string,
  book: Links | null,
  person: string,
  typed: string,
  now: number = Date.now(),
): Promise<string | null> => {
  if (!book) return null
  for (let id of await book.ids(person)) {
    if (await password(secret, { person, id }) != typed) continue
    let standing = await book.held(person, id)
    return standing ? await whose(standing, book, now) : null
  }
  return null
}

/**
 * Taking one back, by its id or by enough of the front of one to find it — the
 * minter reads the id off the answer that minted the link, and a prefix is
 * what somebody types. Answers the ids that went, so a caller that named a
 * prefix matching nothing is told rather than reassured.
 */
export let revoke = async (
  book: Links,
  person: string,
  said: string,
): Promise<string[]> => {
  let gone = (await book.ids(person)).filter((id) => id.startsWith(said))
  for (let id of gone) await book.drop(person, id)
  return gone
}
