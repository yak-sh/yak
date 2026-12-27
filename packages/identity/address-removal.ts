// A person takes an address off their own account, and puts it back from one
// that remains. The write is the directory's (./graph.ts); here the addresses
// that remain are written to, each with a link sealed for it alone. The link
// signs nobody in: it puts that one address back.
import { mint } from '@yaks/graph'
import type { Bundle } from '@yaks/graph'
import { status } from '@yaks/graph/errors'
import type { Letter } from '@yaks/mail/directory-letter'
import { shown } from '@yaks/phone'
import { apex, type Host, signupAddress } from '@yaks/platform/host'
import { SIGNIN_ADDRESS } from '@yaks/platform/routes'
import { opened, seal } from '@yaks/platform/seal'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { refuse, rejected } from '@yaks/tools/arguments'
import {
  addressesIn,
  LAPSED_UNDO,
  ONLY,
  type Removed,
  removedOf,
  UNDO,
} from './addresses.ts'
import { canon, texted } from './signin-rules.ts'

/** What a host lends taking an address off. */
export type RemovalHost = {
  store: Meta
  secret: string
  env: Host
  letterRows: (letter: Letter) => Bundle[]
  /** texts a number that remains; whether the text left */
  text: (to: string, words: string) => Promise<boolean>
  now?: () => number
}

type Undo = { removed: string; by: string }

let said = (address: string) => texted(address) ? shown(address) : address
let day = (at: string) =>
  new Date(at).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })

let write = async (store: Meta, bundle: Bundle) => {
  try {
    await store.apply([bundle], KERNEL)
  } catch (error) {
    let http = status(error)
    if (http < 500) throw rejected(http, (error as Error).message)
    throw error
  }
}

/** Take `typed` off `person`, and tell the addresses that remain. Answers
 * what the person is told. */
export let removeAddress = async (
  { store, secret, env, letterRows, text, now = Date.now }: RemovalHost,
  person: string,
  typed: string,
): Promise<string> => {
  let address = canon(typed)
  let all = (await addressesIn((q) => store.query(q), person))
    .map((a) => a.address)
  if (!all.includes(address)) {
    throw refuse('missing', 'That address does not sign you in.')
  }
  let remain = all.filter((a) => a != address)
  if (!remain.length) throw refuse('conflict', ONLY)
  let eid = mint()
  let until = new Date(now() + UNDO).toISOString()
  let links = await Promise.all(remain.map(async (by) => {
    let t = await seal('address', { removed: eid, by } satisfies Undo, secret)
    return [
      by,
      `https://${apex(env)}${SIGNIN_ADDRESS}?t=${encodeURIComponent(t)}`,
    ] as const
  }))
  let letters = links.filter(([to]) => !texted(to)).flatMap(([to, link]) =>
    letterRows({
      to,
      subject: `${said(address)} no longer signs in to your account`,
      name: 'yaks.app Operator',
      replyTo: signupAddress(env),
      body: `${said(address)} was removed from your yaks.app account. It no ` +
        'longer signs you in, and the sign-in codes and links already sent ' +
        'there have stopped working. Browsers already signed in stay signed ' +
        `in.\n\nIf you did not want this, put it back by ${
          day(until)
        }: ${link}\n\nYour Operator at yaks.app`,
    })
  )
  await write(store, {
    entity: { eid: '$removed' },
    $removeAddress: { person, address, remain, eid, until, letters },
  })
  let told = await Promise.all(
    links.map(async ([to, link]) =>
      !texted(to) || await text(
        to,
        `yaks.app: ${
          said(address)
        } no longer signs in to your account. If you did not want this, put it back by ${
          day(until)
        }: ${link}`,
      )
    ),
  )
  let reached = remain.filter((_, i) => told[i]).map(said)
  let missed = remain.filter((_, i) => !told[i]).map(said)
  return [
    `${said(address)} no longer signs you in.`,
    reached.length &&
    `A link sent to ${reached.join(' and ')} puts it back until ${day(until)}.`,
    missed.length && `The text to ${missed.join(' and ')} could not be sent.`,
  ].filter(Boolean).join(' ')
}

let undoOf = async ({ store, secret }: RemovalHost, t: string) => {
  let undo = t ? await opened<Undo>('address', t, secret) : null
  if (typeof undo?.removed != 'string' || typeof undo.by != 'string') {
    throw refuse('missing', LAPSED_UNDO)
  }
  let [row] = await store.query(
    line`.entity.eid=${undo.removed}&.signin_removed`,
  )
  let removed = removedOf(row)
  if (!removed) throw refuse('missing', LAPSED_UNDO)
  return { ...undo, address: said(addressIn(removed)) }
}

let addressIn = (r: Removed) => r.email ?? r.phone ?? ''

/** The address a link puts back, for its page to name. Opening it writes
 * nothing, so a mail scanner puts nothing back. */
export let restorable = async (
  host: RemovalHost,
  t: string,
): Promise<string> => (await undoOf(host, t)).address

/** Put back the address a link names, and answer it. */
export let restoreAddress = async (
  host: RemovalHost,
  t: string,
): Promise<string> => {
  let { removed, by, address } = await undoOf(host, t)
  await write(host.store, {
    entity: { eid: '$restored' },
    $restoreAddress: { removed, by },
  })
  return address
}
