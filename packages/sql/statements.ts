// The statement capability a storage adapter lends to indexes beside its
// graph. It carries no connection, file, native-library path or schema cache.
import type { Row, Settled } from './driver.ts'
import type { Expr, Raw, Stmt } from './ast.ts'

/** Synchronous statements over the same storage and transaction as the graph.
 * An adapter may omit this capability when its storage is not SQL-backed. */
export type Statements = {
  query: (statement: Stmt) => Row[]
  /** Render a definition for comparison with the schema this connection uses. */
  render?: (statement: Stmt) => Raw
  /** A table's physical name as a statement names it. */
  tableName?: (stored: string) => string
  /** That an archetype's stored descriptor, `tables`, holds the component
   * `comp`, as this store's vocabulary writes descriptors (./archetype.ts
   * `descriptorHolds`). Absent, a descriptor holds a component by its name. */
  holds?: (tables: Expr, comp: string) => Expr
  /** The components a stored descriptor (`archetype.tables`) names, as a
   * statement writes them. Absent, its entries are those names. */
  named?: (tables: string) => readonly string[]
  /** Whether other hosts can write this storage. */
  ownership: 'exclusive' | 'shared'
  /** Whether this async context owns the active transaction on this connection. */
  inside?: () => boolean
  /** Compound-select limit of the adapter's statement engine. */
  arms?: number
  /** Entity rows point at the standard archetype table. A missing pointer
   * is corruption to report and repair before reading the entity. */
  archetypes?: boolean
  /** Invalidation tokens include writes, DDL and rollback, and other hosts.
   * A `data` token of one `table` moves only with writes naming that table
   * (@yaks/sql `revision`): for a table no trigger writes. */
  revision: (scope: 'schema' | 'catalog' | 'data', table?: string) => number
  /** A unit on the adapter's transaction, nested where needed. A held writer
   * is awaited before the body starts, without blocking the calling thread.
   * The body is synchronous: an adapter's transaction may commit when it
   * returns (`Driver.tx`). */
  atomic: <R extends Settled>(body: () => R) => R | Promise<R>
  /** Named engine facilities; only the adapter knows how to load them. */
  facilities?: { vector?: () => void }
  /** What this connection reads, where it is not main as it stands: main as
   * of a transaction, or a branch, whose writes reach no other host. */
  mode?: Mode
  /** The versions the store keeps, where it keeps history. */
  versions?: Versions
  /** The archive outside the database this store reads, where it has one. */
  kept?: ArchivedText
}

/** The text an archive outside the database holds under an address, once it
 * has left the tables a property's text reads (./derived.ts). What resolves
 * the values history or trash recorded asks it where text answers nothing.
 * It belongs to one store, and so stands beside the read overrides, which
 * every store of a vocabulary shares: what is compiled is kept by them. */
export type ArchivedText = (address: string) => string | undefined

/** What a store keeps history with, as statements its history plugin hands
 * it (@yaks/journal over @yaks/sqlite): `clock` takes the id of the
 * transaction a unit's versions name, and `tip` reads the newest one's; each
 * answers it as `id`. */
export type History = {
  clock: Stmt
  tip: Stmt
  /** False for a store that makes no branch, which needs no versions of a
   * component main keeps none of. */
  branches?: false
}

/** One version of an entity's component: what it held from transaction `from`
 * (null where it held it before history began) until `to`, 0 while it holds it
 * still. An entity lies deleted while its `tombstone` has an open version. */
export type Version = {
  eid: string
  comp: string
  value: Record<string, unknown>
  from: number | null
  to: number
  /** A stored value names text the store could not read. */
  incomplete?: true
}

/** Which versions are asked for: of these entities, of these components, that
 * stood at any time from just before transaction `since` through `until`, or
 * holding `text` in a value. Each left out narrows nothing. */
export type VersionsAsked = {
  eids?: string[]
  comps?: string[]
  since?: number
  until?: number
  text?: string
}

/** The versions a store with history keeps of main's components, oldest
 * first, read as the components are. One declared `journal: false` has only
 * those kept before it was. */
export type Versions = { of: (asked: VersionsAsked) => Version[] }

/** What a connection to a store with history reads: main as of a
 * transaction, or a branch, which reads main as it stood at its fork under
 * its own rows. */
export type Mode = { at: number } | { branch: number; fork: number }

/** Require the SQL capability rather than guessing where the host stores data. */
export let statements = (storage: { statements?: Statements }): Statements => {
  if (!storage.statements) {
    throw new Error('this storage offers no SQL statements')
  }
  return storage.statements
}
