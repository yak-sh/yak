import type { Plugin } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { idb, wireIdb } from './idb.ts'
import { type Client, type ClientOpts, replica } from './replica.ts'

export type { Client, ClientOpts, ClientWatchOpts } from './replica.ts'

/** A replica with browser storage defaults. A host can supply either vault. */
export let client = (
  vocab: Vocab,
  plugins: Plugin[] = [],
  opts: ClientOpts = {},
): Client =>
  replica(vocab, plugins, {
    ...opts,
    vault: opts.vault ?? (globalThis.indexedDB ? idb() : false),
    wireVault: opts.wireVault ?? (globalThis.indexedDB ? wireIdb() : false),
  })
