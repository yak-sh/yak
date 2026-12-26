// Where a secret's value is kept: a vault. The graph holds the name and the
// handle; the vault holds what the handle stands for, keyed by the secret's
// entity id, and the salt a handle is hashed under to make its sentinel.
//
// A vault is the one thing that differs between the places a graph runs, so
// this package keeps none but memory (below), for a test or a graph that lasts
// as long as its process. A vault that stores somewhere lives with that
// storage and meets this shape: a directory of private files on a box
// (@yaks/cli), a D1 database on yaks.app (@yaks/d1). The plugin, the reveal and
// the records store are written against this type alone, and every method may
// answer now or later, so a vault that has to ask a network is as good as one
// that reads a file.

import type { Eid } from '@yaks/graph'
import { locks } from '@yaks/fp'

/** What a vault keeps for one secret: the handle the graph holds for it and
 * the value. References are kept separately so they cannot be sent as values. */
export type Sealed = {
  /** the secret's name, where the write carried it */
  name?: string
  handle: string
  value?: string
  /** An unresolved 1Password reference; runtime readers return no value. */
  op?: string
  /** What a person allows of a credential, kept beside it: never a value, and
   * never written by the graph, whose writes give only the fields above. */
  terms?: Record<string, unknown>
}

/** Metadata for a retained version; values stay inside the vault. */
export type Trashed = {
  id: string
  eid: Eid
  handle: string
  name?: string
  at: number
  /** SHA-256 of the value as it is stored, from a vault that stores it
   * encrypted and saves it unchanged (@yaks/d1) */
  digest?: string
}

type Maybe<T> = T | Promise<T>

/** A place to keep secrets. A failure trying again may cure throws an error
 * carrying `retryable: true`, and is tried again (./plugin.ts `sealing`); any
 * other is a defect. */
export type Vault = {
  /** the key every sentinel this vault hands out is hashed under
   * (./sentinel.ts) */
  salt: () => Maybe<Uint8Array>
  /** Put back the salt of the vault an export came from (./export.ts), so the
   * sentinels it handed out keep working. Sentinels made under the salt this
   * replaces stop working. */
  resalt: (salt: Uint8Array) => Maybe<void>
  read: (eid: Eid) => Maybe<Sealed | undefined>
  /** Read selected secrets together when the storage can share a round trip.
   * An unreadable value can fail independently of the other rows. */
  readMany?: (
    eids: readonly Eid[],
  ) => Maybe<Map<Eid, PromiseSettledResult<Sealed>>>
  seal: (eid: Eid, sealed: Sealed) => Maybe<void>
  /** Seal independent credentials in one trip when the vault can. Results
   * follow input order, with one outcome per credential. */
  sealMany?: (
    entries: readonly (readonly [Eid, Sealed])[],
  ) => Maybe<PromiseSettledResult<void>[]>
  /** Retain the current value in trash, then remove it from active reads. */
  drop: (eid: Eid) => Maybe<void>
  /** Retained versions, newest first, with no credential values. */
  trash: () => Maybe<Trashed[]>
  /** Read a retained version privately, without changing active values or trash. */
  past: (id: string) => Maybe<Sealed | undefined>
  /** Restore a retained version, preserving any displaced active value. */
  restore: (id: string) => Maybe<boolean>
  /** Permanently remove one retained version after a person's choice. */
  purge: (id: string) => Maybe<void>
  /** every secret it keeps, by entity id */
  all: () => Maybe<[Eid, Sealed][]>
  /** run `fn` with this secret held against every other writer — the other
   * callers in this process, and on a box the other processes too — so a
   * read, a change and the write back are one step */
  lock: <T>(eid: Eid, fn: () => Promise<T>) => Promise<T>
}

/** A vault that answers at once: what a config read on the spot needs
 * (./reveal.ts `peek`). A box's files and memory are both this. */
export type Local =
  & Omit<Vault, 'read' | 'all' | 'trash' | 'past' | 'restore' | 'purge'>
  & {
    read: (eid: Eid) => Sealed | undefined
    all: () => [Eid, Sealed][]
    trash: () => Trashed[]
    past: (id: string) => Sealed | undefined
    restore: (id: string) => boolean
    purge: (id: string) => void
  }

/** One lock per key, within this process: each caller waits for the one
 * before it (@yaks/fp `locks`). */
export let queue = (): Vault['lock'] => locks()

/** A vault in memory: its secrets last as long as the process, which is right
 * for a graph that does too, and for a test. */
export let ramVault = (): Local => {
  let kept = new Map<Eid, Sealed>()
  let trash = new Map<string, { eid: Eid; sealed: Sealed; at: number }>()
  let archive = (eid: Eid) => {
    let sealed = kept.get(eid)
    if (sealed) trash.set(crypto.randomUUID(), { eid, sealed, at: Date.now() })
  }
  let seal = (eid: Eid, sealed: Sealed) => {
    if (JSON.stringify(kept.get(eid)) != JSON.stringify(sealed)) archive(eid)
    kept.set(eid, sealed)
  }
  let salt = crypto.getRandomValues(new Uint8Array(32))
  return {
    salt: () => salt,
    resalt: (was) => void (salt = was.slice()),
    read: (eid) => kept.get(eid),
    seal,
    drop: (eid) => {
      archive(eid)
      kept.delete(eid)
    },
    trash: () =>
      [...trash].reverse().map(([id, { eid, sealed, at }]) => ({
        id,
        eid,
        handle: sealed.handle,
        ...sealed.name ? { name: sealed.name } : {},
        at,
      })),
    past: (id) => trash.get(id)?.sealed,
    restore: (id) => {
      let found = trash.get(id)
      if (!found) return false
      seal(found.eid, found.sealed)
      trash.delete(id)
      return true
    },
    purge: (id) => void trash.delete(id),
    all: () => [...kept],
    lock: queue(),
  }
}
