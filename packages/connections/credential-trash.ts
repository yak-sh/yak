// A retained credential is private vault data; the graph says whose it is.
// Only its owner sees its metadata, restores it, or confirms a permanent purge.
import type { Bundle, Comp } from '@yaks/graph'
import { connectionHistory } from './mod.ts'
import { purgingCredential } from './effects.ts'
import type { Trashed } from '@yaks/secrets'
import { line } from '@yaks/query'
import type { Kind } from '@yaks/dashboard/confirm-kind'
import type { Directory } from './connection-reads.ts'
import { idOf } from '@yaks/platform/listing'
import type { Space } from '@yaks/platform/directory-types'
import { vouched, type Who } from '@yaks/platform/caller'
import { vaulted, type Vaulting, vaultOf } from './vault.ts'
import { refuse } from '@yaks/tools/arguments'

export type Credential = Trashed & {
  integration: string
  row: Bundle
  deleted: boolean
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** Whether this space shows the person's private connections. */
export let personalSpace = async (
  dir: Directory,
  space: Space,
  person: string,
): Promise<boolean> =>
  (await dir.seats(person, 'owner')).some((s) =>
    s.own && s.space.eid == space.eid
  )

/** Metadata only. Current ownership wins over historical ownership. */
export let retainedCredentials = async (
  env: Vaulting,
  dir: Directory,
  space: Space,
  personal?: string,
): Promise<Credential[]> => {
  if (!vaulted(env)) return []
  let saved = await vaultOf(env).trash()
  let eids = [...new Set(saved.map((s) => s.eid))]
  if (!eids.length) return []
  let live = await dir.read(line`.entity.eid=${eids}&.connection&?secret`)
  let current = new Map(live.map((b) => [b.entity.eid, b]))
  let previous = await connectionHistory(
    dir.trash,
    eids.filter((eid) => !current.has(eid)),
  )
  return saved.flatMap((one) => {
    let row = current.get(one.eid) ?? previous.get(one.eid)
    let c = comp(row, 'connection')
    let owner = c?.owner && idOf(c.owner as string)
    return row && owner && (owner == space.eid || owner == personal)
      ? [{
        ...one,
        integration: String(c?.integration ?? one.name ?? 'Connection'),
        row,
        deleted: !current.has(one.eid),
      }]
      : []
  })
}

export let credentialAt = async (
  env: Vaulting,
  dir: Directory,
  space: Space,
  person: string,
  id: string,
): Promise<Credential | null> =>
  (await retainedCredentials(
    env,
    dir,
    space,
    await personalSpace(dir, space, person) ? person : undefined,
  )).find((one) => one.id == id) ?? null

/** Restore its connection and chosen value without disturbing later app bindings. */
export let restoreCredential = (
  env: Vaulting,
  dir: Directory,
  one: Credential,
  who: Who,
): Promise<string> =>
  vaultOf(env).lock(one.eid, async () => {
    let saved = await vaultOf(env).past(one.id)
    if (!saved) {
      throw refuse(
        'conflict',
        'This saved credential is no longer available. Choose another saved version.',
      )
    }
    await dir.apply({
      entities: [{
        entity: { eid: one.eid },
        ...one.deleted ? { connection: one.row.connection as Comp } : {},
        secret: {
          ...comp(one.row, 'secret'),
          value: saved.value ?? saved.op ?? '',
        },
      }],
    }, vouched(who))
    return `${one.integration}'s saved credential is restored. Its connection is available on this page; choose which apps use it.`
  })

/** Purge one saved version, and its connection's history once nothing of it is
 * left. Safe to run again after it was cut off. */
export let purgeCredential = (
  env: Vaulting,
  dir: Pick<Directory, 'purgeTrashEntities'>,
  { id, eid }: Pick<Credential, 'id' | 'eid'>,
): Promise<void> => {
  let vault = vaultOf(env)
  return vault.lock(eid, async () => {
    await vault.purge(id)
    let [active, saved] = await Promise.all([vault.read(eid), vault.trash()])
    if (!active && !saved.some((s) => s.eid == eid)) {
      await dir.purgeTrashEntities([eid])
    }
  })
}

/** Erase one saved version for good. `before` commits what the broker is owed
 * in place of a plain write, for a host that records the erasure with it. */
export let eraseCredential = async (
  env: Vaulting,
  dir: Directory,
  one: Credential,
  who: Who,
  before: (work: Bundle[]) => Promise<unknown> = async (work) => {
    if (work.length) await dir.stamp({ entities: work }, vouched(who))
  },
): Promise<string> => {
  let vault = vaultOf(env)
  await vault.lock(one.eid, async () =>
    before(purgingCredential(
      one.eid,
      one.id,
      await vault.past(one.id),
      comp(one.row, 'connection')?.broker,
    )))
  await purgeCredential(env, dir, one)
  return `The saved ${one.integration} credential version is permanently erased.`
}

export let trashedCredential: Kind<Credential, Vaulting> = {
  kind: 'credentialerase',
  find: (dir, space, target, env, person) =>
    credentialAt(env, dir, space, person ?? '', target),
  typed: (one) => one.integration,
  title: (one) => `Erase the saved ${one.integration} credential for good?`,
  until: () =>
    'The saved credential remains private and recoverable in the trash.',
  lines: (_space, one) => [
    `the saved ${one.integration} credential version from ${
      new Date(one.at).toISOString()
    }`,
    'the chance to restore this saved version; its current connection and other saved versions remain',
  ],
  press: () => 'Erase this saved credential forever',
  act: (env, dir, _space, one, who) => eraseCredential(env, dir, one, who),
}
