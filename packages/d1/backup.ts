// A vault as backup entries: its stored rows exactly as D1 keeps them, still
// sealed under the vault's key, and the yak export that holds that key and the
// salt. Nothing here decrypts. The host binds the vault and resolves the
// recipients inside `yakExport`, so this module imports no backup code: an
// entry is shaped to @yaks/backup's SourceEntry by structure.
//
// The salt row is created before the rows are read, so it is in the same
// SELECT as every secret. The rows are one SELECT, so they are one consistent
// cut. They are held whole in the isolate while the entry is read: D1 has no
// paging in this read, and a result D1 refuses fails the entry. Nothing returns
// part of the table.

import type { D1Vault } from './vault.ts'

export type VaultEntry = {
  name: string
  compression: 'none'
  open(): Promise<ReadableStream<Uint8Array>>
}

/** A yak export as armored age text, with the names of the worker's own
 * credentials it holds, so the entry can refuse one that cannot open the rows. */
export type YakExport = { text: string; keys: readonly string[] }

export let vaultEntries = (options: {
  vault: Pick<D1Vault, 'rows' | 'salt'>
  yakExport: () => Promise<YakExport | null>
}): VaultEntry[] => [
  {
    name: 'vault/rows',
    compression: 'none',
    open: async () => {
      // Creating the salt row first puts it in the same read as the secrets.
      await options.vault.salt()
      let rows = await options.vault.rows()
      return new Blob([JSON.stringify({ rows })]).stream()
    },
  },
  {
    name: 'vault/yak',
    compression: 'none',
    open: async () => {
      let exported = await options.yakExport()
      if (!exported) {
        throw new Error(
          'no yak export: the space has no recovery keys, or the vault is not configured',
        )
      }
      if (!exported.keys.includes('VAULT_KEY')) {
        throw new Error(
          'the yak export does not hold VAULT_KEY, so the vault rows could never be opened',
        )
      }
      return new Blob([exported.text]).stream()
    },
  },
]
