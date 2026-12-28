// Where a connection's credential is kept on yaks.app: the `VAULT` D1
// database, every value in it encrypted under `VAULT_KEY` (@yaks/d1
// `d1Vault`). The directory seals into it after a write commits and reads
// from it when a call goes out (graph.ts, connections.ts); nothing else holds
// a key.
//
// One vault per binding and key, so every seal and every read in this isolate
// shares its lock queue and the salt it has already read.
//
// Without the database or the key — the workerd probes that set neither, a
// deploy before the secret was put — the vault is shut: writing a key is
// refused before anything commits, and a deleted connection has nothing to
// drop.
import { type D1Vault, d1Vault, vaultKey } from '@yaks/d1'
import type { Sealed, Vault } from '@yaks/secrets'
import type { D1Like } from '@yaks/d1'
import { elapsed } from '@yaks/workerd/hops'

let no = (): never => {
  throw new Error('no vault is set up here')
}

/** Where a host records what it erases for good, for a restored backup to
 * leave out (@yaks/directory/erasure-outbox `Outbox`, by shape). */
export type Recording = {
  record: (
    of: string,
    addresses: { kind: string; id: string }[],
  ) => Promise<void>
  finish: (of: string) => Promise<void>
}

export type HostedVault = Vault & {
  /** Permanently erase these eids' values and saved versions, recorded in
   * `ledger` first. Every caller says where, or that its host records none. */
  erase: (eids: string[], ledger: Recording | undefined) => Promise<void>
  /** Finish an erase cut off after its record: the recorded values alone, each
   * an eid and digest, since a later one may be kept under the same eid. */
  eraseValues: (values: [string, string][]) => Promise<void>
  /** `reused`: this eid is saved under again after an erase, as a browser
   * sign-in's is. Any other erased eid keeps nothing again. */
  seal: (
    eid: string,
    sealed: Sealed,
    how?: { reused?: boolean },
  ) => void | Promise<void>
}

let shut: HostedVault = {
  salt: no,
  resalt: no,
  read: no,
  seal: no,
  all: no,
  drop: () => {},
  trash: () => [],
  past: () => undefined,
  restore: () => false,
  purge: () => {},
  erase: async () => {},
  eraseValues: async () => {},
  lock: (_, fn) => fn(),
}

// A value is recorded by its digest, never by its eid alone: a browser sign-in
// is saved again under the same one. An erase cut off after its record is run
// again by the directory's trash pass, so `finish` is asked even when nothing
// is left to record.
let recorded =
  (vault: D1Vault): HostedVault['erase'] => async (eids, ledger) => {
    if (!ledger) return await vault.erase(eids)
    let gone = Map.groupBy(await vault.digests(eids), ([eid]) => eid)
    for (let [eid, kept] of gone) {
      await ledger.record(
        eid,
        kept.map(([, digest]) => ({
          kind: 'credential',
          id: `${eid}/${digest}`,
        })),
      )
    }
    await vault.erase(eids)
    for (let eid of eids) await ledger.finish(eid)
  }

// Each wait on the database a `vault_wait` (timing.ts), and each wait for a
// key's lease a `vault_lock_wait`, summed over the request that waited.
let timed = (vault: D1Vault): HostedVault => {
  let waiting =
    <A extends unknown[], T>(fn: (...a: A) => Promise<T>) => (...a: A) =>
      elapsed('vault_wait', () => fn(...a))
  return {
    ...vault,
    salt: waiting(vault.salt),
    resalt: waiting(vault.resalt),
    read: waiting(vault.read),
    readMany: waiting(vault.readMany),
    seal: waiting(vault.seal),
    sealMany: waiting(vault.sealMany),
    drop: waiting(vault.drop),
    all: waiting(vault.all),
    trash: waiting(vault.trash),
    past: waiting(vault.past),
    restore: waiting(vault.restore),
    purge: waiting(vault.purge),
    erase: waiting(recorded(vault)),
    eraseValues: waiting(vault.eraseValues),
    lock: (eid, fn) => {
      // Only the wait for the lease is the lock's: what runs under it is
      // timed as itself.
      let { promise: taken, resolve } = Promise.withResolvers<void>()
      let out = vault.lock(eid, () => (resolve(), fn()))
      void elapsed('vault_lock_wait', () => Promise.race([taken, out]))
        .catch(() => {})
      return out
    },
  }
}

/** What a host keeps credentials in: a vault it already holds (`vault`, a
 * server's own files), or the database and its key's base64 to open one with. */
export type Vaulting = { vault?: Vault; VAULT?: D1Like; VAULT_KEY?: string }

// A vault a host lends, able to erase: the active value goes, then every
// version kept of it, the one the drop itself retained among them. Such a
// vault is in no nightly copy, so there is nothing to record.
let erasing = (vault: Vault): HostedVault => ({
  ...vault,
  erase: async (eids) => {
    for (let eid of eids) {
      await vault.lock(eid, async () => {
        await vault.drop(eid)
        for (let was of await vault.trash()) {
          if (was.eid == eid) await vault.purge(was.id)
        }
      })
    }
  },
  eraseValues: async () => {},
})
let lent = new WeakMap<Vault, HostedVault>()

// Per binding, then per key: the workerd probes share one database between
// kernels that may each be handed a key.
let vaults = new WeakMap<object, Map<string, HostedVault>>()

/** Whether this deploy can keep a key. */
export let vaulted = (env: Vaulting): boolean =>
  !!env.vault || !!env.VAULT && !!env.VAULT_KEY

/** The vault this env lends or its bindings open, or the shut one. */
export let vaultOf = (env: Vaulting): HostedVault => {
  if (env.vault) {
    let held = lent.get(env.vault) ?? erasing(env.vault)
    lent.set(env.vault, held)
    return held
  }
  let { VAULT: db, VAULT_KEY: key } = env
  if (!db || !key) return shut
  let keyed = vaults.get(db) ?? new Map<string, HostedVault>()
  vaults.set(db, keyed)
  let held = keyed.get(key) ?? timed(d1Vault(db, vaultKey(key)))
  keyed.set(key, held)
  return held
}
