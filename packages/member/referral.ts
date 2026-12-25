/** Personal invites, public share links and sign-up attribution.
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { type Host, signupAddress, url } from '@yaks/platform/host'
import { INVITE, INVITED } from '@yaks/platform/names'
import type { Invitation } from '@yaks/dashboard/account-rows'
import { type Referred, shareLink } from './referral-link.ts'
import type { RecordedReferral } from '@yaks/platform/directory-types'

export { shareLink } from './referral-link.ts'

// Letters and digits a person can read off a screen without mistaking one
// for another: no 0 or o, no 1, i or l.
let ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

/** How long a code is: 31⁵, some 28 million, so a fresh one is free almost
 * every time. */
export let LENGTH: number = 5

/** A fresh code, from `random` bytes. */
let minted = (
  random: Uint8Array = crypto.getRandomValues(new Uint8Array(LENGTH)),
) => [...random].map((b) => ALPHABET[b % ALPHABET.length]).join('')

// A name as the words carry it: one line, nothing the code's brackets could
// be mistaken for.
let plain = (name: string) =>
  name.replace(/[(),\s]+/g, ' ').trim().slice(0, 40) || 'a friend'

/// words('Jeff', 'k7q2m') -> 'Hi yaks.app, sign me up! (invite from Jeff, k7q2m)'
/// words('Ana (Books), Ltd', 'k7q2m') -> 'Hi yaks.app, sign me up! (invite from Ana Books Ltd, k7q2m)'
/** What the text or the letter says: the person who invited them by name,
 * and their code. */
export let words = (name: string, code: string): string =>
  `Hi yaks.app, sign me up! (invite from ${plain(name)}, ${code})`

/// codeIn('Hi yaks.app, sign me up! (invite from Jeff, k7q2m)') -> 'k7q2m'
/// codeIn('hi yaks.app sign me up (Invite from Jeff,K7Q2M)') -> 'k7q2m'
/// codeIn('Hi yaks.app, sign me up!') -> null
/** The code in the words someone sent, wherever they put it, or null. */
export let codeIn = (said: string): string | null =>
  /\(\s*invite from [^()]*,\s*([a-z0-9]{4,12})\s*\)/i.exec(said)?.[1]
    .toLowerCase() ?? null

/// linkOf({ APEX: 'yaks.app' }, 'k7q2m') -> 'https://yaks.app/i/k7q2m'
/** The link a friend opens on the web to be invited by whoever holds
 * `code`. */
export let linkOf = (env: Host, code: string): string =>
  url(env, `${INVITED}${code}`)

/// texted('+18885550100', 'Hi') -> 'sms:+18885550100?&body=Hi'
/** The `sms:` link that opens a text to `number` holding `said`. `?&body=`
 * is the spelling both iOS and Android read. */
export let texted = (number: string, said: string): string =>
  `sms:${number}?&body=${encodeURIComponent(said)}`

/// mailed('signup@yaks.app', 'Hi') -> 'mailto:signup@yaks.app?subject=Sign%20me%20up&body=Hi'
/** The number someone typed, as their own phone dials it (a local number or
 * one with its country's code), or undefined for anything else.
 *
 * ```ts
 * import { numberOf } from '@yaks/member/referral'
 * import { equal } from '@yaks/testing'
 * equal(numberOf('(269) 555-0142'), '2695550142')
 * equal(numberOf('+44 7700 900123'), '+447700900123')
 * equal(numberOf('Sam'), undefined)
 * ```
 */
export let numberOf = (typed: string): string | undefined => {
  let number = typed.replace(/[\s().-]/g, '')
  return /^\+?\d{7,15}$/.test(number) ? number : undefined
}

/** The `mailto:` link that opens a letter to `address` holding `said`. */
export let mailed = (
  address: string,
  said: string,
  subject = 'Sign me up',
): string =>
  `mailto:${encodeURIComponent(address).replace('%40', '@')}?subject=${
    encodeURIComponent(subject)
  }&body=${encodeURIComponent(said)}`

/** How many times a fresh code is tried before minting gives up: two
 * collisions in a row among 28 million codes is already a bug. */
let TRIES = 3

type Code = 'code' | 'share'
type Codes = Partial<Record<Code, string>>
type Writes = { stamp(mutation: { entities: Bundle[] }): Promise<unknown> }
type CodeDirectory = Writes & { referralCodes(person: string): Promise<Codes> }

let mintShare = () => minted(crypto.getRandomValues(new Uint8Array(10)))

/** How long an invite link's code is: whoever holds one joins, so nobody
 * guesses it. */
let JOINING = 16

/** A fresh code for an invite link into a space or an app. */
export let mintJoin = (): string =>
  minted(crypto.getRandomValues(new Uint8Array(JOINING)))

/// joinCode('/invite/abcdefghjkmnpqrs') -> 'abcdefghjkmnpqrs'
/// joinCode('/invite') -> undefined
/** The code an invite link carries in its path. */
export let joinCode = (path: string): string | undefined =>
  path.startsWith(`${INVITE}/`)
    ? /^[a-z0-9]{16}$/.exec(path.slice(INVITE.length + 1).toLowerCase())?.[0]
    : undefined

/** The link that lets whoever opens it join, by its `code`. */
export let joinLink = (env: Host, code: string): string =>
  url(env, `${INVITE}/${code}`)

// The directory enforces uniqueness and keeps the first concurrent write.
let saveCode = async (
  dir: Writes,
  person: string,
  kind: Code,
  mint: () => string,
): Promise<string> => {
  for (let n = 1;; n++) {
    let code = mint()
    try {
      await dir.stamp({
        entities: [{
          entity: { eid: person },
          referral_code: { [kind]: code },
          $was: { referral_code: { [kind]: token(null) } },
        }],
      })
      return code
    } catch (e) {
      if (e instanceof Stale && typeof e.current == 'string') return e.current
      if (n == TRIES) throw e
    }
  }
}

/** The person's formal invite code, minted the first time it is needed. */
export let codeOf = async (
  dir: CodeDirectory,
  person: string,
  mint: () => string = minted,
): Promise<string> =>
  (await dir.referralCodes(person)).code ??
    await saveCode(dir, person, 'code', mint)

/** The person's public share code. It can be published on any link. */
export let shareCodeOf = async (
  dir: CodeDirectory,
  person: string,
): Promise<string> =>
  (await dir.referralCodes(person)).share ??
    await saveCode(dir, person, 'share', mintShare)

let fill = (dir: Writes, person: string, held: Codes) =>
  Promise.all([
    held.code ?? saveCode(dir, person, 'code', minted),
    held.share ?? saveCode(dir, person, 'share', mintShare),
  ])

/** Prepare the codes while a person is elsewhere in their account. The first
 * read travels with the page's own; the rest runs `apart` from the page's
 * request, whose readings a write counted on it would forget. The host lends
 * `apart` (@yaks/workerd/hops), since browser scripts bundle this module. */
export let codeAhead = async (
  dir: CodeDirectory & { hasPerson(person: string): Promise<boolean> },
  person: string,
  apart: (work: () => Promise<void>) => Promise<void>,
): Promise<void> => {
  let held = await dir.referralCodes(person)
  if (held.code && held.share) return
  await apart(async () => {
    if (await dir.hasPerson(person)) await fill(dir, person, held)
  })
}

/** The person's invite and public share links, over the host's own addresses. */
export let invitation = async (
  env: Host,
  dir: CodeDirectory & {
    nameAt(person: string): Promise<string | null>
    referrals(person: string): Promise<RecordedReferral[]>
  },
  person: string,
  numberOf: () => Promise<string | null>,
): Promise<Invitation> => {
  let [[code, share], number, name, referrals] = await Promise.all([
    dir.referralCodes(person).then((held) => fill(dir, person, held)),
    numberOf(),
    dir.nameAt(person),
    dir.referrals(person),
  ])
  let said = words(name ?? '', code)
  let address = signupAddress(env)
  let people = referrals.filter((r) => !r.badge)
  let given = people.flatMap((r) => r.rewarded ? [r.rewarded.until] : [])
  return {
    said,
    link: linkOf(env, code),
    share: shareLink(url(env, '/'), share),
    text: number ? texted(number, said) : null,
    mail: mailed(address, said),
    address,
    joined: people.length,
    built: given.length,
    through: given.length
      ? given.reduce((a, b) => Date.parse(b) > Date.parse(a) ? b : a)
      : null,
  }
}

/** The eid of the referral that brought `invitee` in. Each person earns one
 * referral when they sign up. */
export let referralEid = (invitee: string): string =>
  identityEid('referral', [invitee])

let credited = async (
  dir: Writes,
  invitee: string,
  inviter: string | undefined,
  badge?: { app: string; space: string },
  friend = false,
) => {
  try {
    await dir.stamp({
      entities: [
        {
          entity: { eid: referralEid(invitee) },
          $was: { entity: { eid: null } },
          referral: { invitee, ...inviter ? { inviter } : {} },
          ...badge ? { badge_referral: badge } : {},
        },
        ...friend
          ? [{
            entity: { eid: '$friend' },
            $friend: { person: inviter, other: invitee, verdict: 'approved' },
          }]
          : [],
      ],
    })
    return true
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    return false
  }
}

type Space = { eid: string; trashed?: unknown }
type Attribution = Writes & {
  referrer(code: string): Promise<string | null>
  shareReferrer(code: string): Promise<string | null>
  referral(invitee: string): Promise<RecordedReferral | null>
  invitation(eid: string): Promise<{ by: string | null } | null>
  inviteLink(at: { eid: string }): Promise<{ by: string | null } | null>
  at(eid: string): Promise<Space | null>
  appAt(
    eid: string,
  ): Promise<{ space: Space; app: { trashed?: unknown } } | null>
  owners(space: Space): Promise<string[]>
  built(person: string): Promise<boolean>
  signingUp(person: string): Promise<boolean>
}

// An app's owner is the sender when its space has one owner. A badge still
// rewards its space, including when the space is owned by a team.
let spaceCredit = async (
  dir: Attribution,
  invitee: string,
  space: Space | null,
  badge?: string,
) => {
  if (!space || space.trashed) return false
  let owners = await dir.owners(space)
  if (owners.includes(invitee)) return false
  let inviter = owners.length == 1 ? owners[0] : undefined
  if (!inviter && !badge) return false
  return credited(
    dir,
    invitee,
    inviter,
    badge ? { app: badge, space: space.eid } : undefined,
  )
}

/** What brought somebody in. A seat accepted directly carries its sender. */
export type Referral = Referred | { inviter: string }

let inviterOf = async (
  dir: Attribution,
  by: Extract<
    Referral,
    { code: string } | { ref: string } | { invitation: string } | {
      inviter: string
    }
  >,
): Promise<string | null> =>
  'code' in by
    ? await dir.referrer(by.code)
    : 'ref' in by
    ? await dir.shareReferrer(by.ref)
    : 'invitation' in by
    ? (await dir.invitation(by.invitation) ??
      await dir.inviteLink({ eid: by.invitation }))?.by ?? null
    : by.inviter

/**
 * Record the sign-up once, for the source of the last referral followed.
 * Existing builders and self-referrals earn no month. A newcomer's work in
 * the home page's box belongs to their sign-up. Formal personal invites
 * also give the newcomer a friend request.
 */
export let credit = async (
  dir: Attribution,
  invitee: string,
  by: Referral | null | undefined,
): Promise<boolean> => {
  if (!by) return false
  let [had, pending] = await Promise.all([
    dir.referral(invitee),
    dir.signingUp(invitee),
  ])
  if (had || !pending && await dir.built(invitee)) return false
  if ('from_space' in by) {
    return spaceCredit(dir, invitee, await dir.at(by.from_space))
  }
  if ('app' in by || 'from_app' in by) {
    let app = 'app' in by ? by.app : by.from_app
    let origin = await dir.appAt(app)
    if (!origin || origin.app.trashed) return false
    return spaceCredit(
      dir,
      invitee,
      origin.space,
      'app' in by ? app : undefined,
    )
  }
  let inviter = await inviterOf(dir, by)
  if (!inviter || inviter == invitee) return false
  return credited(dir, invitee, inviter, undefined, 'code' in by)
}

/** What a sign-up credited by hand reads and writes of its directory. */
export type HandCredit = Attribution & {
  personAt(email: string): Promise<string>
}

/** A sign-up credited by hand to the person who invited them, for an invite
 * that went out without its link. Only an owner of the platform's space may,
 * the credit is the one a link would have written, and the month it owes is
 * given at once when the newcomer has already built. */
export let handCredit = async (
  dir: HandCredit,
  asker: { role: string | null; platform: string },
  said: { invitee: string; inviter: string },
  reward: (referral: RecordedReferral) => Promise<unknown>,
): Promise<{ status: number; body: unknown }> => {
  let no = (status: number, code: string, message: string) => ({
    status,
    body: { error: { code, message } },
  })
  if (asker.role != 'owner') {
    return no(
      403,
      'not_owner',
      `a credit is given by an owner of ${asker.platform}`,
    )
  }
  let [invitee, inviter] = await Promise.all([
    dir.personAt(said.invitee),
    dir.personAt(said.inviter),
  ])
  if (!invitee) {
    return no(404, 'no_invitee', "nobody has the invitee's address")
  }
  if (!inviter) {
    return no(404, 'no_inviter', "nobody has the inviter's address")
  }
  let had = await dir.referral(invitee)
  if (had) {
    return {
      status: 200,
      body: {
        credited: had.inviter == inviter,
        already: true,
        inviter: had.inviter,
      },
    }
  }
  if (!await credit(dir, invitee, { inviter })) {
    return no(
      409,
      'not_credited',
      'the invitee had already built before signing up, so no invite brought them in',
    )
  }
  let [referral, built] = await Promise.all([
    dir.referral(invitee),
    dir.built(invitee),
  ])
  if (referral && built) await reward(referral)
  return { status: 200, body: { credited: true, inviter, rewarded: built } }
}
