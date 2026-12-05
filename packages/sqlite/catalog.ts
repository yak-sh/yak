import { Unpointed } from './error.ts'
// Immutable table sets and a connection-revision snapshot: planning reads no
// persistent rows until a catalog mutation or rollback invalidates that snapshot.
import {
  type Archetype,
  Archetypes,
  type Naming,
  namingOf,
  satisfies,
} from '@yaks/archetype/sets'
import {
  and,
  type ArchetypeSet,
  archetypeSet,
  col,
  type Driver,
  isNull,
  not,
  oneOf,
  select,
  table,
} from '@yaks/sql/core'
import { revision } from '@yaks/sql/core'
import { tableVersion } from './versions.ts'

let caches = new WeakMap<Driver, {
  naming: Naming
  sets: Archetypes
  text: Map<string, Archetype>
  // The last snapshot and the catalog version it was read at (below).
  descriptorVersion?: number
  tableVersion?: string
  schemaVersion?: number
  descriptors?: ArchetypeSet
  ids?: Map<string, number>
  version?: number
  set?: ArchetypeSet
}>()
let cacheFor = (driver: Driver) => {
  let cache = caches.get(driver), naming = namingFor(driver)
  if (cache?.naming != naming) {
    cache = { naming, sets: new Archetypes(naming), text: new Map() }
    caches.set(driver, cache)
  }
  return cache
}

/** How this connection's descriptors name components: by the identities of
 * the vocabulary its statements are written with (@yaks/archetype
 * `namingOf`). */
export let namingFor = (driver: Driver): Naming => namingOf(driver.stored?.v)

/** A cache of sets named as this connection's descriptors name them. */
export let setsFor = (driver: Driver): Archetypes =>
  new Archetypes(namingFor(driver))

/** The set of the components `tables` names, as this connection's
 * descriptors describe it: its eid and descriptor. */
export let setOf = (driver: Driver, tables: Iterable<string>): Archetype =>
  cacheFor(driver).sets.intern(tables)

/** Decode a descriptor once, independent of its transaction-local row id:
 * the set it describes, under the names this connection's statements write. */
export function descriptor(driver: Driver, text: string): Archetype {
  let cache = cacheFor(driver)
  let a = cache.text.get(text)
  if (!a) {
    a = cache.sets.decode(text)
    cache.text.set(text, a)
  }
  return a
}

function snapshot(
  driver: Driver,
  pending?: ReadonlyMap<number, readonly string[]>,
): ArchetypeSet {
  let cache = cacheFor(driver)
  let v = revision(driver, 'catalog')
  if (cache.version == v && cache.set) return cache.set
  // An incomplete catalog is corruption, never permission for the planner
  // to discover presence in component tables. The writer repairs it.
  let missing = driver.query(select({
    cols: [col('eid')],
    from: table('entity'),
    where: and(
      isNull(col('archetype')),
      ...pending?.size ? [not(oneOf(col('id'), [...pending.keys()]))] : [],
    ),
  }))
  if (missing.length) throw new Unpointed(missing.map((r) => String(r.eid)))
  cache.version = v
  return cache.set = fresh(driver).descriptors!
}

// The descriptors this connection holds, read again only where one may have
// moved since (@yaks/sql `revision`).
let fresh = (driver: Driver) => {
  let cache = cacheFor(driver)
  let version = revision(driver, 'descriptors')
  if (cache.descriptorVersion != version || !cache.descriptors) {
    // SQLite's data_version hears every peer commit. The table's own clock
    // distinguishes a changed descriptor from an unrelated graph write,
    // without rereading the entire catalog. Schema changes still invalidate
    // it, even when a table or its triggers were replaced outside the graph.
    // A store owning its file keeps no clock: every statement that could
    // move a descriptor passes through it, and only those move the revision.
    let clock = driver.file ? tableVersion(driver, 'archetype') : undefined
    let schema = revision(driver, 'schema')
    if (
      !cache.descriptors || clock === undefined ||
      cache.tableVersion != clock || cache.schemaVersion != schema
    ) {
      let ids = new Map<string, number>()
      let all = select({
        cols: [col('entity'), col('tables')],
        from: table('archetype'),
      })
      for (let row of driver.query(all)) {
        let a = descriptor(driver, String(row.tables))
        ids.set(a.eid, Number(row.entity))
      }
      cache.descriptors = archetypeSet(cache.sets, ids)
      cache.ids = ids
    }
    cache.tableVersion = clock
    cache.schemaVersion = schema
    cache.descriptorVersion = version
  }
  return cache
}

/** Every descriptor the file holds, as the set it describes by its entity
 * id: the very read the catalog keeps (`catalog`), so a look at them all
 * after an install costs the planner nothing, and none again while no
 * statement moves one. Unlike a plan's catalog it asks nothing of owners. */
export let standing = (driver: Driver): Map<number, Archetype> => {
  let { ids, sets } = fresh(driver)
  return new Map([...ids!].map(([eid, id]) => [id, sets.get(eid)!]))
}

/**
 * Descriptors this connection wrote, by entity id and table set, where they
 * are all that moved one since revision `from` (@yaks/sql `revision`): a
 * catalog current then takes them in and stays current, so the next plan
 * reads none of the descriptors it held. Any other catalog is read again.
 */
export function described(
  driver: Driver,
  from: number,
  rows: readonly { id: number; tables: string }[],
): void {
  let cache = cacheFor(driver)
  if (!cache.ids || cache.descriptorVersion != from) return
  let was = cache.descriptors
  for (let { id, tables } of rows) {
    cache.ids.set(descriptor(driver, tables).eid, id)
  }
  cache.descriptors = archetypeSet(cache.sets, cache.ids)
  cache.descriptorVersion = revision(driver, 'descriptors')
  if (driver.file) cache.tableVersion = tableVersion(driver, 'archetype')
  if (cache.set == was) cache.set = cache.descriptors
}

/**
 * A lazy, single-plan catalog snapshot. Value-only queries do not need it;
 * the first component-presence or kind predicate loads it and all others share
 * that snapshot.
 * Create one per compile, not once per connection. Compile and execute inside
 * the same transaction, so another writer cannot change the catalog between.
 */
export function catalog(
  driver: Driver,
  pending?:
    | ReadonlyMap<number, readonly string[]>
    | (() => ReadonlyMap<number, readonly string[]>),
): ArchetypeSet {
  let loaded = false
  let current: ArchetypeSet | undefined
  let moved: ReadonlyMap<number, readonly string[]> | undefined
  let shapes = () =>
    moved ??= typeof pending == 'function' ? pending() : pending
  let cache = cacheFor(driver)
  let choose = (predicate: Parameters<ArchetypeSet>[0]) => {
    if (!loaded) {
      current = snapshot(driver, shapes())
      loaded = true
    }
    return current?.(predicate)
  }
  if (pending) {
    Object.defineProperty(choose, 'pending', {
      get: () => {
        let pending = shapes()
        return pending?.size
          ? {
            ids: [...pending.keys()],
            matching: (predicate: Parameters<ArchetypeSet>[0]) =>
              [...pending].filter(([, tables]) =>
                satisfies(predicate, { tables })
              ).map(([id]) => id),
          }
          : undefined
      },
    })
  }
  return Object.defineProperty(choose, 'held', {
    get: () => {
      if (shapes()?.size) return true
      if (!cache.descriptors) return false
      let version = revision(driver, 'descriptors')
      if (cache.descriptorVersion == version) return true
      if (
        cache.tableVersion === undefined ||
        cache.schemaVersion != revision(driver, 'schema') ||
        cache.tableVersion != tableVersion(driver, 'archetype')
      ) return false
      // Only descriptor freshness is proven. snapshot() still checks for
      // corrupt owners before handing this set to a plan.
      cache.descriptorVersion = version
      return true
    },
  }) as ArchetypeSet
}
