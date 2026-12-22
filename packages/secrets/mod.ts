/**
 * @yaks/secrets — secrets that flow through the graph and are kept somewhere
 * else.
 *
 * A secret is an entity wearing `secret{name, value}`. It is written with its
 * value like anything else; the plugin takes the value out in the first phase
 * of the write and puts the secret's handle — a random token it keeps for as
 * long as the secret lives — where it was, and once the write commits it seals
 * the value into a vault. The graph, its journal, its
 * sync and its backups only ever hold the handle, which is safe to show anyone.
 * Code that calls out is handed the sentinel instead: the handle hashed under
 * the vault's salt, the one string a swap on the way out replaces with the
 * value.
 *
 * ```ts
 * import { loadVocab } from '@yaks/vocab'
 * import { type Bundle, graph } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { effectDoc } from '@yaks/effects'
 * import { ramVault, reveal, sealed, secrets, secretsDoc } from '@yaks/secrets'
 *
 * let vocab = loadVocab([secretsDoc, effectDoc])
 * let vault = ramVault()
 * let write = (b: Bundle[]) => g.apply(b, { trusted: true })
 * let g = graph({ storage: ram(vocab), vocab, plugins: [secrets(vault, write, vocab)] })
 * await g.apply([sealed('MAIL_TOKEN', 'cf-token')])
 * // g.read('.secret') → value: '[set]'
 * // await reveal(vault, 'MAIL_TOKEN') → 'cf-token'
 * ```
 *
 * Trusted code asks for a value by name ({@link reveal}); a config names one
 * as `{"secret": "NAME"}` (@yaks/cli). A name nothing was written for falls
 * back to the environment source the host supplies. A kept `op://` reference
 * stays unresolved; interactive commands can read one explicitly with
 * `opRead` from `@yaks/secrets/op`, which starts the `op` command and so
 * never loads where there is no operating system.
 *
 * This package says what a vault is ({@link Vault}) and keeps one in memory;
 * a vault that stores somewhere lives with that storage: private files on a
 * box in @yaks/cli, a D1 database in @yaks/d1. The host hands its vault to the
 * plugin (`@yaks/secrets/graph`).
 * While a value is on its way to the vault its secret wears `provisional`
 * (@yaks/effects). A failed seal leaves `failed{reason}` (@yaks/kernel).
 * Hosts compose these vocabularies to record sealing's progress and outcome.
 *
 * Rotations and removals retain previous values in the vault's trash. Active
 * reads and sentinels cannot use trashed values. `vault.trash()` lists metadata
 * without values. Trusted code reads a retained value with `past(id)` without
 * changing it or activating it; it can write that value through the ordinary
 * graph sealing path while keeping the retained version for old snapshots.
 * `restore(id)`
 * recovers a version, retaining any displaced
 * active value, and `purge(id)` permanently removes only that trashed version.
 * Hosts expose purging through a person's explicit confirmation. Restoring a
 * graph secret with its retained handle also restores its most recent value
 * when no active value exists.
 *
 * @module
 */

export { secretsDoc } from './vocab.ts'
export { carries, retryable, SECRET, secrets } from './plugin.ts'
export {
  handle,
  isHandle,
  PREFIX,
  SENTINEL,
  sentinel,
  sentinels,
  swap,
  swapBytes,
} from './sentinel.ts'
export {
  type Local,
  queue,
  ramVault,
  type Sealed,
  type Trashed,
  type Vault,
} from './vault.ts'
export { isOpRef } from './ref.ts'
export {
  peek,
  reveal,
  revealOf,
  reveals,
  sentinelOf,
  type Sources,
} from './reveal.ts'
export { sealed, secretEid, secretEids, unsealed } from './sealed.ts'
export { type Records, records } from './records.ts'
