// SQLite staging and private import of scrubbed store snapshots. Vocabulary
// comes from the matching platform build, not from running a restored app.
import { blobs, sqliteBlobs } from '@yaks/blob'
import { backupValues } from '@yaks/durable-object/backup'
import { type Namespace, stubOf } from '@yaks/durable-object/door'
import { snapshot } from '@yaks/durable-object/snapshot'
import { edges, traverse } from '@yaks/edge'
import { system } from '@yaks/fp'
import { type Graph, graph } from '@yaks/graph'
import { keys } from '@yaks/key'
import { backed } from '@yaks/journal'
import { plugins as journal } from '@yaks/journal/graph'
import type { StoreAddress } from '@yaks/platform/restore'
import { catalogue, type Driver } from '@yaks/sql'
import { type Opts, statements, storage } from '@yaks/sqlite'
import type { Vocab } from '@yaks/vocab'
import { RESTORE_METHOD } from './object-hosts.ts'
import type { StagedPlatform, StagedStore } from './restore-platform.ts'

/** Bind an imported file for scrub without booting any store services. The
 * build supplies the matching vocabulary and SQLite read/versions options. */
export let stagedStore = (
  sql: Driver,
  words: () => { vocab: Vocab; options?: Opts },
): StagedStore => {
  let held: ReturnType<typeof graph> | undefined
  return {
    sql,
    graph() {
      if (held) return held
      let { vocab, options } = words()
      let tables = new Set(catalogue(sql).map(({ name }) => name))
      let kept = storage(sql, vocab, {
        ...options,
        // History reads as entities, where the file keeps any.
        ...tables.has('journal_tx') && vocab.comp('_change')
          ? {
            backed: { ...options?.backed, ...backed(vocab, options?.derived) },
          }
          : {},
        extend: [traverse(vocab), ...options?.extend ?? []],
        schemaReady: () => true,
      })
      let plugins = tables.has('journal_tx')
        ? journal({ storage: kept, vocab }, {
          feed: false,
          ...options?.history ? { versions: true } : {},
        })
        : []
      return held = graph({
        vocab,
        storage: kept,
        plugins: [
          edges(vocab),
          keys(vocab),
          // Text a settled call says is kept as the store keeps its own.
          ...tables.has('blob')
            ? [blobs(vocab, sqliteBlobs(statements(sql)))]
            : [],
          ...plugins,
        ],
      })
    },
  }
}

/** The graphs of the staged stores that hold any rows. An object nobody ever
 * opened is copied as an empty file, with no table to read. */
export let stagedGraphs = (
  staged: ReadonlyMap<StoreAddress, StagedStore>,
): [StoreAddress, Graph][] =>
  [...staged].filter(([, { sql }]) =>
    catalogue(sql).some(({ name }) => name === 'entity')
  ).map(([address, store]) => [address, store.graph()])

/** Copy a successful recovery's scrubbed stores into a still-isolated
 * namespace. On failure discard the destination account's staging resources;
 * this function does not retry a partial fleet import or open it for traffic. */
export let installStores = async (
  staged: StagedPlatform,
  sql: (address: StoreAddress) => Driver,
  target: {
    STORE: Namespace
    BUILDER: Namespace
    /** Resolve the backup's logical handles as the destination build does. */
    name(address: StoreAddress): string
  },
): Promise<void> => {
  for (let [address, { at, kv, alarm }] of staged.stores) {
    let driver = sql(address)
    // Once isolated and scrubbed there are no concurrent writers. Stream
    // pages without creating backup triggers in the staging database.
    let copy = snapshot(driver, {
      clock: { ...system, now: () => at },
      beside: () => ({ format: 1, kv: backupValues(kv), alarm }),
      isolated: true,
    })
    let ns = address.kind === 'operator' ? target.BUILDER : target.STORE
    let door = stubOf(ns, target.name(address)) as ReturnType<typeof stubOf> & {
      [RESTORE_METHOD](body: ReadableStream<Uint8Array>): Promise<Response>
    }
    let taken = await copy
    if (taken.refused !== undefined) throw new Error(taken.refused)
    let reply = await door[RESTORE_METHOD](taken.body)
    if (!reply.ok) throw new Error(`store restore refused (${reply.status})`)
    let received = await reply.json() as { at: number; alarm: number | null }
    if (received.at !== at || received.alarm !== alarm) {
      throw new Error('store restore receipt does not match the staged cut')
    }
  }
}
