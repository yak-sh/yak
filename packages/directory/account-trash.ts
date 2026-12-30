// An expendable test account's end: into the trash with its spaces, and gone for
// good once confirmed, over what a host lends (./erasing-host.ts).
import type { Kind } from '@yaks/dashboard/confirm-kind'
import { type Bundle, minted } from '@yaks/graph'
import { isTestAddress, isTestNumber } from '@yaks/platform/bots'
import { r2RawObjects } from '@yaks/platform/bucket'
import { picturesOf } from '@yaks/platform/profile-picture'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Row as DirRow } from '@yaks/platform/directory-row'
import type { Space, Trashed } from '@yaks/platform/directory-types'
import { platformSpace, protectedSpace } from '@yaks/platform/names'
import { emailLine } from '@yaks/identity/signin-rules'
import { line, sub } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { visits } from '@yaks/visits/visits'
import { doomed, returnsOf } from './erase.ts'
import { claimed, erase, ledger, purgedRows, unvisited } from './erasing.ts'
import type { ErasingHost } from './erasing-host.ts'
import { expendable } from './idle-spaces.ts'
import { mark } from './trashing.ts'

// ---- an account's end ----
//
// Test accounts use the same retained trash as their spaces. Revoking their
// credentials happens only during an explicit permanent purge.
export type Closing = {
  person: string
  trashed: boolean
  /** The account remains in trash until its owner confirms a purge. */
  pending?: boolean
  /** The account as it was named: its address, or its eid. */
  address: string
  spaces: Space[]
  seats: Space[]
  /** The seat each kept space's ownership passes to. */
  heirs: { space: Space; seat: string }[]
}

// An account is named by its address, or by its eid when its row has none: a
// person a credential wrote back after their erase is a bare `person{}`
// (T-147822). Such a row is nobody who signs in, so it is as expendable as a
// test account, unless it is a newcomer still building or has a number that
// is a person's. One of the fleet's numbers is no person's: what the platform
// made for it, as for a fleet address, is a test account (T-7587).
let accountRow = async (host: ErasingHost, named: string) => {
  let [row] = await host.meta().query(
    minted(named)
      ? line`.entity.eid=${named}&.person ?email ?phone ?newcomer ?trashed`
      : line`${sub(emailLine(named))} ?email ?trashed`,
  ) as unknown as DirRow[]
  return row ?? null
}

let account = async (host: ErasingHost, named: string) => {
  let row = await accountRow(host, named)
  if (!row) return null
  let address = row.email?.address
  let number = row.phone?.number
  let spent = address
    ? expendable(address)
    : number
    ? isTestNumber(number)
    : !row.newcomer
  if (!spent) {
    throw refuse(
      'access',
      `${named} is not an expendable test account: only those are erased here`,
    )
  }
  return row
}

export let closing = async (
  host: ErasingHost,
  dir: Directory,
  address: string,
): Promise<Closing | null> => {
  let row = await accountRow(host, address)
  if (!row) return null
  let person = row.entity.eid
  let out: Closing = {
    person,
    address,
    trashed: !!row.trashed,
    spaces: [],
    seats: [],
    heirs: [],
  }
  for (let { space } of await dir.seated(person)) {
    if ((await dir.owners(space)).some((p) => p != person)) {
      out.seats.push(space)
      continue
    }
    let left = (await dir.members(space)).filter((p) => p != person)
    let people = []
    for (let p of left) {
      if (!isTestAddress(await dir.emailAt(p) ?? '')) people.push(p)
    }
    if (!people.length && !protectedSpace(space)) {
      out.spaces.push(space)
      continue
    }
    let heir = people[0] ?? left[0]
    if (!heir) {
      throw refuse(
        'conflict',
        `${address} is the only one in ${space.slug}, which the platform ` +
          'keeps: seat its fixture there first',
      )
    }
    out.seats.push(space)
    out.heirs.push({ space, seat: (await dir.member(space, heir))!.eid })
  }
  return out
}

// The row last, so an erase that dies halfway is finished by asking again.
export let closed = async (
  host: ErasingHost,
  dir: Directory,
  address: string,
  who: Who,
): Promise<Closing | null> => {
  if (!await account(host, address)) return null
  let c = (await closing(host, dir, address))!
  for (let space of c.spaces) {
    if (!space.trashed) await host.trashSpace(dir, space, who)
  }
  await mark(dir, c.person, who, {})
  return { ...c, pending: true }
}

/** Restore the account record; its owner can restore each space separately. */
export let untrashAccount = (
  dir: Directory,
  person: string,
  who: Who,
): Promise<Bundle[]> => mark(dir, person, who, null)

export let trashedAccount: Kind<Closing, ErasingHost> = {
  kind: 'account',
  find: async (dir, space, target, host) =>
    platformSpace(space) && await account(host, target)
      ? await closing(host, dir, target)
      : null,
  typed: (c) => c.address,
  title: (c) => `Erase ${c.address} from the trash?`,
  until: () =>
    'The account and its saved work remain in the trash until restored or purged.',
  stop: (c) => c.trashed ? '' : 'Move the account to the trash first.',
  lines: (
    _space,
    c,
  ) => [
    c.address,
    ...c.spaces.map((s) => `${s.slug}: its apps and everything saved`),
  ],
  press: () => 'Erase account forever',
  act: async (host, dir, _space, c, who) => {
    let numbers = [] as string[]
    for (let space of c.spaces) {
      let out = await erase(host, dir, await doomed(dir, space, c.person), who)
      if (out.trashed) {
        return 'Newly owned spaces moved to trash. Confirm the account purge separately.' +
          returnsOf(numbers)
      }
      numbers.push(...out.returning ?? [])
    }
    if (c.heirs.length) {
      await dir.stamp({
        entities: c.heirs.map(({ seat }) => ({
          entity: { eid: seat },
          member: { role: 'owner' },
        })),
      }, vouched(who))
    }
    await buried(host, dir, c.person, who)
    return `${c.address} is erased from the trash.${returnsOf(numbers)}`
  },
}

// A person gone: their credentials before their row, so none of them can
// write the row back, then the row, whose death cascades to every seat,
// grant and invite naming them, and with it each address they signed in with
// before (`signin_email`, which would only let go of them), then the stores
// their browsers were given and they never installed, which nobody else can
// reach.
export let buried = async (
  host: ErasingHost,
  dir: Directory,
  person: string,
  who: Who,
): Promise<void> => {
  if (host.erasures(dir)) {
    let row = await accountRow(host, person)
    await claimed(host, dir, person, row?.trashed as Trashed | undefined, who, [
      { kind: 'person', id: person },
    ])
  }
  let held = await dir.read(
    line`(.browser_session.person=${person} | .oauth_grant.person=${person} | .cli_grant.person=${person} | .standing_link.person=${person} | .signin_removed.person=${person} | .grant.person=${person} | .app_customer.person=${person})`,
  )
  let earlier = await dir.read(line`.signin_email&.key.of=${person}`)
  await host.signedOut(person)
  let files = r2RawObjects(host.BLOBS)
  let pictures = await files.list(picturesOf(person))
  if (pictures.length) await files.delete(pictures)
  let gone = await dir.stamp({
    entities: [person, ...earlier.map((b) => b.entity.eid)]
      .map((eid) => ({ entity: { eid }, tombstone: {} })),
  }, vouched(who))
  await purgedRows(dir, gone, [person, ...held.map((b) => b.entity.eid)])
  for (let given of await visits(ledger(host), { by: person })) {
    await unvisited(host, given, true)
  }
  await host.erased(dir, person)
}
