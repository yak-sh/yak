// The platform's nightly backup: what is copied and in what order, from what a
// host lends. Making a night is @yaks/backup/nightly's; when one is made is
// `run_backup`'s (./effects.ts). Who can read a copy comes from the platform
// space's recovery keys, which the host resolves: no caller names one.
import type { Anchor } from '@yaks/backup'
import { pagedFiles } from '@yaks/backup/bucket'
import {
  type Exclusion,
  publishing,
  type Witness,
} from '@yaks/backup/exclusions'
import { type Nightly, type Receipt } from '@yaks/backup/nightly'
import { pagedEntries } from '@yaks/backup/paged'
import { type S3, s3, type S3Key } from '@yaks/backup/s3'
import { stateIn } from '@yaks/backup/state'
import type { Objects } from '@yaks/blob'
import type { Clock } from '@yaks/fp'
import { vaultEntries } from '@yaks/d1'
import type { Namespace } from '@yaks/durable-object/door'
import { type FilesHost, platformBuckets } from '@yaks/platform/backup'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { workbenchEntries } from '@yaks/sandbox/backup'
import {
  GIT_STORE,
  pagedStoreBackup,
  type StoreBackup,
} from './backup-source.ts'
import type { Outbox } from './erasure-outbox.ts'

/** The ledger the directory's erasures are numbered in. */
export let LEDGER: string = PLATFORM_STORE

/** Where a copy goes and who can open it. */
export type Target = {
  to: S3
  key(): S3Key | Promise<S3Key>
  /** the recovery keys in effect */
  recipients(): Promise<readonly string[]>
  /** the record kept apart from both the source and the destination */
  witness: {
    exclusions: Witness
    anchor(night: string): Pick<Anchor, 'record'>
  }
  clock?: Clock
  fetch?: typeof fetch
}

/** Everything the nightly copy reads and writes. */
export type BackupHost = Target & {
  files: FilesHost
  stores: { STORE: Namespace; BUILDER: Namespace }
  storeName?: StoreBackup['name']
  vault: Parameters<typeof vaultEntries>[0]
  erasures: Pick<Outbox, 'cut'>
  /** the source commit serving now, for a restore to deploy */
  commit?: Nightly['commit']
  /** a private bucket of its own, for progress */
  state: Pick<Objects, 'load' | 'put' | 'swap'>
  tell(receipt: Receipt): Promise<void>
}

let under = (at: S3, name: string): S3 => ({
  ...at,
  prefix: `${at.prefix}${name}/`,
})

/** Publishes one recorded erasure where a restore reads it. */
export let publisher =
  (at: Target): (event: Exclusion) => Promise<void> => async (event) =>
    await publishing(
      LEDGER,
      s3(under(at.to, 'erasures'), at),
      at.witness.exclusions,
      await at.recipients(),
      { clock: at.clock },
    )(event)

/** The night's sources. The stores come before the files, so the files include
 * whatever a store's copy names. */
export let nightlyBackup = (host: BackupHost): Nightly => ({
  id: 'yaks.app',
  compatibility: 'yaks.app-1',
  sources: [
    pagedStoreBackup(host.stores, {
      id: 'stores',
      directory: PLATFORM_STORE,
      git: GIT_STORE,
      name: host.storeName,
    }),
    pagedEntries('vault', 'vault-1', () => vaultEntries(host.vault)),
    pagedEntries(
      'workbenches',
      'files-1',
      () => workbenchEntries(host.files.BLOBS, host.files.lent, host.files),
    ),
    ...platformBuckets(host.files).map((files) => pagedFiles(files)),
  ],
  destination: s3(under(host.to, 'nights'), host),
  anchor: host.witness.anchor,
  recipients: host.recipients,
  cut: () => host.erasures.cut(LEDGER),
  commit: host.commit,
  ...stateIn(host.state),
  tell: host.tell,
  clock: host.clock,
})
