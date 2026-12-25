/**
 * A space's recovery keys (D-529): who can open an export of the keys the
 * space keeps on yaks.app, so losing yaks.app's vault, or yaks.app, does not
 * lose them. An owner's browser makes an age identity
 * (https://age-encryption.org) and shows it once (./recovery-browser.ts); only
 * its public half, the recipient, is sent here.
 *
 * - `recovery{recipients}` on the space: the keys an export is encrypted to.
 * - `recovery_next{recipients, starts}`: a change that waits. From `starts` on
 *   it stands in place of `recovery`, which the next change writes down.
 *
 * Whoever may choose the recipients can read every key the space holds, so a
 * change takes a signed-in owner's passkey over that exact change, mails every
 * owner in the write that makes it, and waits `WAIT` before exports use it.
 * The first keys replace nobody's and stand at once, unless the passkey was
 * itself added within `WAIT`: a stolen sign-in can add one. Any owner cancels
 * a waiting change without a passkey, since that only keeps what stood.
 *
 * An export holds the space's own connections, with what each was given for
 * and is limited to. Every space's keys share one vault and one salt, so a
 * space's export leaves the salt out. The platform's own space has it, with
 * the platform's OAuth clients and broker keys and the credentials the host
 * was started with (`worker`), `VAULT_KEY` among them. Connections that are a
 * person's own are in no space's export.
 *
 * @module
 */
import type { Bundle, Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { type Built, line } from '@yaks/query'
import { toBase64 } from '@yaks/fp'
import { CONNECTION, type Read, vaultEids } from './mod.ts'
import { challenge, type Relying, request } from '@yaks/passkey'
import type { Sealed } from '@yaks/secrets'
import type { Export } from '@yaks/secrets/export'
import type { ConnectionEnv } from './connection-reads.ts'
import {
  ending,
  openedOn,
  RECOVERY,
  type Recovery,
} from './connections-page.ts'
import type { Letter } from '@yaks/platform/directory-letter'
import type { Space } from '@yaks/platform/directory-types'
import { type Host, url } from '@yaks/platform/host'
import { envelope, signed, type Writer } from '@yaks/platform/letters'
import { platformSpace } from '@yaks/platform/names'
import { managePath } from '@yaks/platform/routes'
import { opened, seal } from '@yaks/platform/seal'
import { vaulted, vaultOf } from './vault.ts'

/** How long a change waits before exports use it. */
export let WAIT: number = 72 * 60 * 60 * 1000

// How long the passkey sheet may stay open, and the most keys a space keeps.
let AGE = 5 * 60 * 1000
let MOST = 8

let listOf = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : []

/** The recovery keys on the space's `row` at `now`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { recoveryOf } from '@yaks/connections/recovery'
 * let row = {
 *   entity: { eid: 's' },
 *   recovery: { recipients: ['a'] },
 *   recovery_next: { recipients: ['b'], starts: '2026-01-04T00:00:00Z' },
 * }
 * equal(recoveryOf(row, Date.parse('2026-01-03')).recipients, ['a'])
 * equal(recoveryOf(row, Date.parse('2026-01-05')), { recipients: ['b'] })
 * ```
 */
export let recoveryOf = (row: Bundle | undefined, now: number): Recovery => {
  let was = listOf((row?.recovery as Recovery | undefined)?.recipients)
  let next = row?.recovery_next as Recovery['next']
  if (!next?.starts) return { recipients: was }
  let recipients = listOf(next.recipients)
  return Date.parse(next.starts) <= now
    ? { recipients }
    : { recipients: was, next: { recipients, starts: next.starts } }
}

/** What a change came to: what the page says, and the passkey request it
 * still needs, with the sealed change to send back beside the answer. */
export type Changed = {
  say: string
  no: boolean
  passkey?: { options: object; held: string }
}

let no = (say: string): Changed => ({ say, no: true })

/** Who asks for a change: a signed-in owner of the space. */
export type Owner = { person: string; name: string }

/** What a host lends: the directory read and written as the platform, the
 * owners' addresses, and a letter as the rows that send it. */
export type Recovering = {
  read: Read
  apply: (bundles: Bundle[]) => Promise<unknown>
  addresses: () => Promise<string[]>
  letterRows: (letter: Letter) => Bundle[]
  passkeys: Passkeys
}

/** What a change asks of the passkeys its owner signs in with
 * (@yaks/identity/passkeys), which a host lends. */
export type Passkeys = {
  /** the passkeys `person` holds */
  passkeysOf(store: Pick<Store, 'query'>, person: string): Promise<unknown[]>
  /** the site a passkey is made for */
  relying(env: Host): Relying
  /** the kept passkey that signed `challenge` in `said`, or why none did */
  proved(
    env: Host,
    store: Store,
    said: string,
    challenge: string,
    now?: number,
  ): Promise<
    | { kept: { person: string; used?: string; made?: string } }
    | { why: string }
  >
}

// The read and the write a passkey check takes of the directory.
type Store = {
  query: (line: Built) => Promise<Bundle[]>
  apply: (bundles: Bundle[]) => Promise<unknown>
}

type RecoveryEnv = ConnectionEnv & { SESSION_SECRET?: string }

type Held = {
  challenge: string
  at: number
  person: string
  space: string
  recipients: string[]
  /** the keys as they stood when it was asked */
  was: string
}

let nowOf = (env: RecoveryEnv) => env.CLOCK?.now() ?? Date.now()

/** The line that reads the recovery keys of the spaces `which` names. */
export let recoveryLine = (which: Built): Built =>
  line`${which}&.space&?recovery&?recovery_next`

let rowOf = async (read: Read, space: string) =>
  (await read(recoveryLine(line`.entity.eid=${space}`)))[0] as
    | Bundle
    | undefined

/** A space's recovery keys now. */
export let recoveryAt = async (
  env: RecoveryEnv,
  read: Read,
  space: string,
): Promise<Recovery> => recoveryOf(await rowOf(read, space), nowOf(env))

let printOf = (r: Recovery) => derivedEid(`recovery|${JSON.stringify(r)}`)

/** Ask to add or remove a recovery key: the passkey request that signs the
 * change. Nothing is written until `change` has its answer. */
export let ask = async (
  env: RecoveryEnv,
  host: Recovering,
  space: Pick<Space, 'eid'>,
  owner: Owner,
  { add, remove }: { add?: string; remove?: string },
): Promise<Changed> => {
  let secret = env.SESSION_SECRET
  if (!secret || !vaulted(env)) {
    return no('Recovery keys are currently unavailable.')
  }
  let at = nowOf(env)
  let stands = await recoveryAt(env, host.read, space.eid)
  // A second change made while one waits builds on it.
  let base = stands.next?.recipients ?? stands.recipients
  let recipients = base.filter((r) => r != remove)
  if (add && !recipients.includes(add)) recipients.push(add)
  if (recipients.length == base.length) {
    return no('That changes nothing. Reload the page to see the current keys.')
  }
  if (!recipients.length) {
    return no('A space keeps at least one recovery key. Make another first.')
  }
  if (recipients.length > MOST) {
    return no(`A space can have at most ${MOST} recovery keys.`)
  }
  let { accepts } = await import('@yaks/secrets/export')
  if (recipients.some((r) => r.length > 4096) || !await accepts(recipients)) {
    return no('That is not a recovery key this space can use.')
  }
  let store = { query: async (q: Built) => await host.read(q) }
  if (!(await host.passkeys.passkeysOf(store, owner.person)).length) {
    return no(
      'Changing recovery keys takes a passkey. Add one in your Profile, then try again.',
    )
  }
  let held: Held = {
    challenge: challenge(),
    at,
    person: owner.person,
    space: space.eid,
    recipients,
    was: printOf(stands),
  }
  return {
    say: '',
    no: false,
    passkey: {
      options: request(host.passkeys.relying(env), held.challenge),
      held: await seal('recovery', held, secret),
    },
  }
}

let LAPSED = 'That took too long, or the keys changed meanwhile. Try again.'

let when = (at: number) =>
  new Date(at).toLocaleString('en-US', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  }) + ' UTC'

let pageOf = (env: RecoveryEnv, slug: string) =>
  url(env, openedOn(managePath('connections', slug), RECOVERY))

// The rows that tell every owner, written with what they tell of.
let telling = async (
  env: RecoveryEnv,
  host: Recovering,
  space: Writer & Pick<Space, 'eid'>,
  subject: string,
  lines: string[],
) => {
  let to = await host.addresses()
  return to.length
    ? host.letterRows({
      ...envelope(space, env),
      to,
      subject,
      body: [...lines, pageOf(env, space.slug), signed(space)].join('\n\n'),
      about: space.eid,
    })
    : []
}

/** Make the change `held` carries, which the passkey answer `said` signed. */
export let change = async (
  env: RecoveryEnv,
  host: Recovering,
  space: Writer & Pick<Space, 'eid'>,
  owner: Owner,
  held: string,
  said: string,
): Promise<Changed> => {
  let now = nowOf(env)
  let h = env.SESSION_SECRET
    ? await opened<Held>('recovery', held, env.SESSION_SECRET)
    : null
  if (
    !h || h.at + AGE < now || h.person != owner.person || h.space != space.eid
  ) return no(LAPSED)
  let row = await rowOf(host.read, space.eid)
  let stands = recoveryOf(row, now)
  if (printOf(stands) != h.was) return no(LAPSED)
  let one = await host.passkeys.proved(
    env,
    { query: async (q) => await host.read(q), apply: host.apply },
    said,
    h.challenge,
    now,
  )
  // An answer already used is not one: its passkey was used since this began.
  if (
    !('kept' in one) || one.kept.person != owner.person ||
    Date.parse(one.kept.used ?? '') >= h.at
  ) return no('That passkey did not confirm the change. Try again.')
  let made = Date.parse(one.kept.made ?? '')
  // A passkey with no date is taken as new. A change made while one waits
  // carries that one's keys, so it waits too.
  let waits = !!stands.recipients.length || !!stands.next ||
    !(made + WAIT <= now)
  let starts = now + WAIT
  let count = h.recipients.length
  let keys = count == 1 ? '1 recovery key' : `${count} recovery keys`
  let title = space.title || space.slug
  let letters = await telling(
    env,
    host,
    space,
    `The recovery keys of ${title} ${waits ? 'will change' : 'were set'}`,
    [
      `${owner.name} ${
        waits ? 'asked to change' : 'set'
      } the recovery keys of ${title}. Whoever holds one can open an export of every key the space has saved.`,
      waits
        ? `The space will have ${keys} from ${
          when(starts)
        }. Until then, exports use the keys it has now. If this was not agreed, any owner can cancel it before then, on the space's Connections page:`
        : `The space has ${keys}, ending in ${
          h.recipients.map(ending).join(', ')
        }. If this was not agreed, remove the key and replace the space's saved credentials, on its Connections page:`,
    ],
  )
  let applied = waits
    ? {
      // What stands is written down, in case it was a change that had waited.
      ...stands.recipients.length
        ? { recovery: { recipients: stands.recipients } }
        : {},
      recovery_next: {
        recipients: h.recipients,
        starts: new Date(starts).toISOString(),
      },
    }
    : {
      recovery: { recipients: h.recipients },
      // Two owners setting the first key at once: one of them is told.
      $was: { recovery: { '': null } },
    }
  try {
    await host.apply([{ entity: { eid: space.eid }, ...applied }, ...letters])
  } catch (e) {
    if (e instanceof Stale) return no(LAPSED)
    throw e
  }
  return {
    say: waits
      ? `Saved. Exports use the new keys from ${
        when(starts)
      }. Every owner has been emailed.`
      : 'Recovery key saved. Download an export below, and keep it apart from the key.',
    no: false,
  }
}

/** Drop the change that waits, keeping the keys that stand. */
export let cancel = async (
  env: RecoveryEnv,
  host: Recovering,
  space: Writer & Pick<Space, 'eid'>,
  owner: Owner,
): Promise<Changed> => {
  let stands = await recoveryAt(env, host.read, space.eid)
  if (!stands.next) {
    return no('No change is waiting. Reload the page to see the current keys.')
  }
  let title = space.title || space.slug
  await host.apply([
    { entity: { eid: space.eid }, recovery_next: null },
    ...await telling(
      env,
      host,
      space,
      `The change to the recovery keys of ${title} was cancelled`,
      [
        `${owner.name} cancelled the change to the recovery keys of ${title} that was waiting. Its keys stay as they were.`,
      ],
    ),
  ])
  return { say: 'The change was cancelled.', no: false }
}

// The platform's own secrets that are nobody's connection: its OAuth clients
// and its brokers' keys (@yaks/connections).
let OURS = /^(oauth_client|broker) /

/** The space's keys as armored age text its recovery keys open, or null for a
 * space with none. A secret the vault cannot read fails it, so an export never
 * leaves one out unsaid. `worker` is what the host was started with, which
 * only the platform's own space is given. */
export let spaceExport = async (
  env: RecoveryEnv,
  read: Read,
  space: Pick<Space, 'eid' | 'store'>,
  worker: () => Record<string, string>,
): Promise<string | null> => {
  let { recipients } = await recoveryAt(env, read, space.eid)
  if (!recipients.length || !vaulted(env)) return null
  let vault = vaultOf(env)
  let ours = platformSpace(space)
  let [kept, platform] = await Promise.all([
    read(line`.${CONNECTION}.owner=${space.eid}`),
    ours ? read(line`.secret&!${CONNECTION}`) : [],
  ])
  let eids = [
    ...kept.flatMap((b) => vaultEids(b.entity.eid)),
    ...platform.filter((b) =>
      OURS.test(String((b.secret as { name?: string }).name ?? ''))
    ).map((b) => b.entity.eid),
  ]
  let secrets: [Eid, Sealed][] = []
  for (let [eid, one] of await vault.readMany!(eids)) {
    if (one.status == 'rejected') throw one.reason
    secrets.push([eid, one.value])
  }
  let whole: Omit<Export, 'at'> = {
    secrets,
    ...ours ? { salt: toBase64(await vault.salt()), worker: worker() } : {},
  }
  let { packed } = await import('@yaks/secrets/export')
  return await packed(whole, recipients, { now: () => nowOf(env) })
}
