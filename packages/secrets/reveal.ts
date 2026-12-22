// Trusted code reads a value from the vault at the moment it uses it. A name
// the vault has no value for falls back to the source its host lends. A kept
// 1Password reference stays unresolved: servers have no 1Password sign-in, and only a
// person's interactive command reads references through opRead.

import { after } from '@yaks/fp'
import type { Eid, Graph } from '@yaks/graph'
import { isOpRef } from './ref.ts'
import { secretEids } from './sealed.ts'
import { sentinel } from './sentinel.ts'
import type { Local, Sealed, Vault } from './vault.ts'

/** Where a name absent from the vault may be found. */
export type Sources = {
  env?: (name: string) => string | undefined
}

// An unresolved reference must neither become an outgoing credential nor
// select a different credential from the environment.
let valueOf = (kept: Sealed | undefined, name: string, s: Sources) => {
  if (kept?.op) return undefined
  let value = kept?.value ?? s.env?.(name)
  return value && isOpRef(value) ? undefined : value
}

export let found = (
  vault: Pick<Vault, 'read'>,
  eids: string[],
): ReturnType<Vault['read']> => {
  let [eid, ...rest] = eids
  return eid
    ? after(vault.read(eid), (kept) => kept ?? found(vault, rest))
    : undefined
}

/** A secret's value, by name. */
export let reveal = (
  vault: Vault,
  name: string,
  s: Sources = {},
): string | undefined | Promise<string | undefined> =>
  after(found(vault, secretEids(name)), (kept) => valueOf(kept, name, s))

/** The value of the secret an entity wears (`secret{name}`), such as a
 * connection's key. */
export let revealOf = async (
  g: Pick<Graph, 'get'>,
  vault: Vault,
  eid: Eid,
): Promise<string | undefined> => {
  let [row] = await g.get([eid], ['secret'])
  let name = (row?.secret as { name?: string } | undefined)?.name
  return name ? await reveal(vault, name) : undefined
}

/** Read selected secrets by name, keeping each value's outcome independent.
 * Both current and legacy addresses share the same storage lookup. */
export let reveals = async (
  vault: Vault,
  names: Iterable<string>,
  s: Sources = {},
): Promise<Map<string, PromiseSettledResult<string | undefined>>> => {
  let addresses = [...new Set(names)].map((name) => ({
    name,
    eids: secretEids(name),
  }))
  if (!addresses.length) return new Map()
  let rows = await vault.readMany?.(addresses.flatMap(({ eids }) => eids))
  let source = rows
    ? {
      read: (eid: string) => {
        let row = rows.get(eid)
        if (row?.status == 'rejected') throw row.reason
        return row?.value
      },
    }
    : vault
  let values = await Promise.allSettled(
    addresses.map(async ({ name, eids }) =>
      valueOf(await found(source, eids), name, s)
    ),
  )
  return new Map(addresses.map(({ name }, i) => [name, values[i]]))
}

/** The sentinel for a secret, by name: its handle hashed under the vault's
 * salt (./sentinel.ts). A name nothing was written for has none. A secret
 * kept as several named parts (a connection's fields) has one for each
 * `part`, its handle and the part's name hashed together; a handle holds no
 * `#`, so none is another's. */
export let sentinelOf = (
  vault: Vault,
  name: string,
  part?: string,
): Promise<string | undefined> =>
  Promise.resolve(found(vault, secretEids(name))).then(async (kept) =>
    kept
      ? sentinel(
        await vault.salt(),
        part == null ? kept.handle : `${kept.handle}#${part}`,
      )
      : undefined
  )

/** A secret's value, by name, answered on the spot. */
export let peek = (
  vault: Local,
  name: string,
  s: Sources = {},
): string | undefined =>
  valueOf(secretEids(name).map((eid) => vault.read(eid)).find(Boolean), name, s)
