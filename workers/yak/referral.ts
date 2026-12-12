// A person's own invite (D-136811 'Invites', T-138777): a QR code a friend
// scans to open a text to yaks.app's number, or a letter to its sign-up
// address, with the words already written, and a link a friend opens on the
// web (`yaks.app/i/<code>`, T-3445). The words and the link carry the
// person's code (`referral_code{code}` on their row in the directory), and
// that code, in a first message or kept from the link on the browser that
// signs up (arrival.ts `referred`), is how a sign-up is traced back to whoever invited
// them.
//
// A seat is the other way in: invite.ts offers a seat in a space to an
// address, and a newcomer who signs up by its letter, or later on a browser
// that opened it, is credited to whoever sent it, for the same month
// (reward.ts). So is an app's badge, to its space. `credit` is the one rule
// for all of them: the most recent link followed is the one credited.
import { identityEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { caught } from '@yaks/workerd/defects'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'
import { type Host, signupAddress, url } from '@yaks/platform/host'
import { INVITED } from '@yaks/platform/names'
import type { Invitation } from '@yaks/platform/account-rows'
import { phoneOf, textable } from './phones.ts'
import type { Referred } from './arrival.ts'
export { qr } from '@yaks/platform/qr'

// Letters and digits a person can read off a screen without mistaking one
// for another: no 0 or o, no 1, i or l.
let ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

/** How long a code is: 31⁵, some 28 million, so a fresh one is free almost
 * every time. */
export let LENGTH = 5

/// minted(new Uint8Array([0, 1, 2, 3, 30])) -> 'abcd9'
/** A fresh code, from `random` bytes. */
export let minted = (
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
export let words = (name: string, code: string) =>
  `Hi yaks.app, sign me up! (invite from ${plain(name)}, ${code})`

/// codeIn('Hi yaks.app, sign me up! (invite from Jeff, k7q2m)') -> 'k7q2m'
/// codeIn('hi yaks.app sign me up (Invite from Jeff,K7Q2M)') -> 'k7q2m'
/// codeIn('Hi yaks.app, sign me up!') -> null
/** The code in the words someone sent, wherever they put it, or null. */
export let codeIn = (said: string) =>
  /\(\s*invite from [^()]*,\s*([a-z0-9]{4,12})\s*\)/i.exec(said)?.[1]
    .toLowerCase() ?? null

/// linkOf({ APEX: 'yaks.app' }, 'k7q2m') -> 'https://yaks.app/i/k7q2m'
/** The link a friend opens on the web to be invited by whoever holds
 * `code`. */
export let linkOf = (env: Host, code: string) => url(env, `${INVITED}${code}`)

/// texted('+18885550100', 'Hi') -> 'sms:+18885550100?&body=Hi'
/** The `sms:` link that opens a text to `number` holding `said`. `?&body=`
 * is the spelling both iOS and Android read. */
export let texted = (number: string, said: string) =>
  `sms:${number}?&body=${encodeURIComponent(said)}`

/// mailed('signup@yaks.app', 'Hi') -> 'mailto:signup@yaks.app?subject=Sign%20me%20up&body=Hi'
/** The `mailto:` link that opens a letter to `address` holding `said`. */
export let mailed = (address: string, said: string) =>
  `mailto:${address}?subject=${encodeURIComponent('Sign me up')}&body=${
    encodeURIComponent(said)
  }`

/** How many times a fresh code is tried before minting gives up: two
 * collisions in a row among 28 million codes is already a bug. */
let TRIES = 3

/**
 * The person's code, minted the first time they ask for it and theirs after
 * that. Two codes are never one: the directory holds `referral_code.code`
 * unique, so a code somebody already holds is refused and another is tried.
 * Two pages of theirs minting at once keep the first one written: the other
 * finds it in place of none, and answers it.
 */
export let codeOf = async (
  dir: Pick<Directory, 'referralCode' | 'stamp'>,
  person: string,
  mint = minted,
): Promise<string> => {
  let held = await dir.referralCode(person)
  if (held) return held
  for (let n = 1;; n++) {
    let code = mint()
    try {
      await dir.stamp({
        entities: [{
          entity: { eid: person },
          referral_code: { code },
          $was: { referral_code: { code: token(null) } },
        }],
      })
      return code
    } catch (e) {
      if (e instanceof Stale && typeof e.current == 'string') return e.current
      if (n == TRIES) throw e
    }
  }
}

/**
 * Mints the person's code ahead of their invite, off the path of whichever
 * dashboard page they open first (manage.ts `foresee`): opening Invite then
 * reads the code with the rest of the page, rather than writing it in a
 * second trip to the directory. Nobody without a row is given one.
 */
export let codeAhead = async (
  dir: Pick<Directory, 'referralCode' | 'stamp' | 'hasPerson'>,
  person: string,
) => {
  if (await dir.referralCode(person) || !await dir.hasPerson(person)) return
  await codeOf(dir, person)
}

/**
 * The number a friend texts to sign up: the platform sender's own
 * (`PHONE_SENDER`'s `number`, else the one its provider picks). Null until
 * signing up by text is on (`TEXT_SIGNUP`) and where no provider holds a key
 * here, so the invite offers no text nobody would read; a provider that can't
 * say just now is reported, and the invite offers the letter alone.
 */
export let numberOf = async (env: Env): Promise<string | null> => {
  if (!await textable(env)) return null
  try {
    return await (await phoneOf(env)).from() ?? null
  } catch (e) {
    caught(e, { request: 'invite number' })
    return null
  }
}

/** The person's invite, their code minted if they had none. */
export let invitation = async (
  env: Env,
  dir: Pick<Directory, 'referralCode' | 'stamp' | 'nameAt' | 'referrals'>,
  person: string,
): Promise<Invitation> => {
  let [code, number, name, referrals] = await Promise.all([
    codeOf(dir, person),
    numberOf(env),
    dir.nameAt(person),
    dir.referrals(person),
  ])
  let said = words(name ?? '', code)
  let address = signupAddress(env)
  return {
    said,
    link: linkOf(env, code),
    text: number ? texted(number, said) : null,
    mail: mailed(address, said),
    address,
    joined: referrals.length,
    built: referrals.filter((r) => r.rewarded).length,
  }
}

/** The eid of the referral that brought `invitee` in, derived from them, so
 * a person is invited once. */
export let referralEid = (invitee: string) => identityEid('referral', [invitee])

let credited = async (
  dir: Pick<Directory, 'stamp'>,
  invitee: string,
  source: { inviter: string } | {
    badge_referral: { app: string; space: string }
  },
) => {
  let parts = 'inviter' in source
    ? { referral: { invitee, inviter: source.inviter } }
    : { referral: { invitee }, ...source }
  try {
    await dir.stamp({
      entities: [{
        entity: { eid: referralEid(invitee) },
        $was: { entity: { eid: null } },
        ...parts,
      }],
    })
    return true
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    return false
  }
}

let builtBefore = async (
  dir: Pick<Directory, 'built' | 'signingUp'>,
  person: string,
) => !await dir.signingUp(person) && await dir.built(person)

// The app that brought the person in and its space, for its owners'
// month. Somebody who already owns that space cannot refer themselves.
let badged = async (
  dir: Pick<Directory, 'appAt' | 'owners' | 'stamp'>,
  invitee: string,
  app: string,
) => {
  let origin = await dir.appAt(app)
  if (!origin || origin.space.trashed) return false
  if ((await dir.owners(origin.space)).includes(invitee)) return false
  return await credited(dir, invitee, {
    badge_referral: { app, space: origin.space.eid },
  })
}

// The person a link credits: whoever holds its code, or sent its
// invitation, else none.
let inviterOf = async (
  dir: Pick<Directory, 'referrer' | 'invitation'>,
  by: Exclude<Referral, { app: string }>,
) =>
  'code' in by
    ? await dir.referrer(by.code)
    : 'invitation' in by
    ? (await dir.invitation(by.invitation))?.by ?? null
    : by.inviter

/** What brought somebody in for somebody else: the most recent referral
 * link their browser followed (arrival.ts `referred`), or a code their first
 * message's words carry (`codeIn`), or the `inviter` who sent the space
 * invitation whose letter signed them up (invite.ts). */
export type Referral = Referred | { inviter: string }

/**
 * Credit `invitee`'s sign-up to whatever brought them in (`Referral`): the
 * person whose code or invitation it was, or the space whose app's badge it
 * was. Their referral is written for the month it gives once they build an
 * app (reward.ts). One rule for every source, whenever they sign up after
 * following it: the most recent link is the one given. Nothing is refused,
 * and nothing is written where the code or the invitation names nobody, the
 * inviter is themselves or they own the badge's space, a referral already
 * brought them in, or they had built an app before, which makes this no
 * sign-up of theirs. What a newcomer built in the home page's box before
 * giving an address is this sign-up's own, not before it. Answers whether
 * it was credited.
 */
export let credit = async (
  dir: Pick<
    Directory,
    | 'referrer'
    | 'referral'
    | 'invitation'
    | 'appAt'
    | 'owners'
    | 'built'
    | 'signingUp'
    | 'stamp'
  >,
  invitee: string,
  by: Referral | null | undefined,
): Promise<boolean> => {
  if (!by) return false
  let [had, built] = await Promise.all([
    dir.referral(invitee),
    builtBefore(dir, invitee),
  ])
  if (had || built) return false
  if ('app' in by) return await badged(dir, invitee, by.app)
  let inviter = await inviterOf(dir, by)
  if (!inviter || inviter == invitee) return false
  if (!await credited(dir, invitee, { inviter })) return false
  // A person's own invite is their friend request too: inviting someone and
  // adding them as a friend are one act, so the newcomer finds it waiting in
  // their Updates and one press makes them friends (@yaks/platform/friends).
  if ('code' in by) {
    await dir.stamp({
      entities: [{
        entity: { eid: '$friend' },
        $friend: { person: inviter, other: invitee, verdict: 'approved' },
      }],
    })
  }
  return true
}
