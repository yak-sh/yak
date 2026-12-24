// The data format. Everything that passes between packages in this family — a
// read's result, a write request, a plugin's contribution to a transaction —
// is a bundle: one entity plus the components to write to it or read from it.
//
//   { entity: { eid: 'b1' }, doc: { title: 'Dune' }, book: { pages: 412 } }
//
// The identity is inside the bundle, under the `entity` key; every other key
// names a component. A write is a PATCH — an omitted property is left alone, a
// `null` property is cleared, a `null` component is removed — so a bundle
// contains what changes and nothing else.
//
// A few reserved keys are never stored as properties. `$delete` and the
// `tombstone` component both mean "delete this entity"; `$was` carries a
// per-property precondition; `$actor` names who is writing. They are components
// in every sense that matters — data attached to an entity — they just exist
// only in transit and inside `apply()` rather than in a table. A plugin adds
// requests of its own by declaring them (./request.ts), and a `$` key nothing
// declared is refused. And that is where they stop:
// what `apply()` returns is composed (./compose.ts) with every `$` key stripped
// except `$alias`, which is how the graph tells the caller which id its
// `$name` became.

import { Misfit } from './errors.ts'

/** An entity's id: a string the client generates (a uuid, or a content hash).
 * A reference property reads back as the target's `eid`, so this is also the
 * type of a reference. */
export type Eid = string

/**
 * An entity's identity: an `eid` the client generated, and whatever the store
 * keeps beside it. `num` is a human-facing number, present only where the
 * plugin that allocates one is registered (@yaks/id): an explicit `null`
 * reports an entity with no number, and absence makes no claim either way.
 */
export type Entity = {
  eid: Eid
  num?: number | null
  /** The letter of the series `num` is counted in (@yaks/id): `T` and `12`
   * are T-12. Absent on a row numbered before series had letters. */
  prefix?: string | null
  /** Portable archetype eid; the SQLite adapter stores its integer identity
   * row id. Derived, not caller-owned. Absent when archetype tracking is not
   * composed in. */
  archetype?: Eid
}

/** A component's properties — a flat object of scalar values, never nested. */
export type Comp = Record<string, unknown>

/**
 * A per-property precondition, keyed by component name then property name: the
 * SHA-256 of the value the caller read, or `null` for "I read no value".
 * `apply()` refuses the whole transaction if any named property has changed
 * since. It is carried on a bundle as `$was`, and works like git's
 * `--ff-only`: the write applies only onto the state it was based on.
 * `$was: {entity: {eid: null}}` requires that the identity is absent; a live
 * row, bare identity or tombstone counts as present.
 */
export type Was = Record<string, Record<string, string | null>>

/**
 * Who is writing, carried on a bundle like a component: the actor the stamp
 * phase records, and optionally the instrument the write came through. The
 * server that received the batch decides whether to trust what a client sent
 * or replace it; `apply()` stamps whatever reaches it.
 */
export type Actor = {
  by?: Eid
  via?: Eid
  /** the transcript whose model turn is making the write, said only by the
   * host that runs the turn (@yaks/provenance `turns`) */
  turn?: Eid
}

/**
 * A patch for one entity. Its identity is under the `entity` key; every other
 * key names a component and maps to its properties, or to `null` to remove that
 * component. The reserved keys `$delete`, `$was`, `$actor` and `$at` look like
 * components but `apply()` acts on them rather than writing them as properties,
 * and a plugin may declare requests of its own.
 */
export type Bundle =
  & {
    /** the identity component: the entity this bundle is about */
    entity: Entity
    /** shorthand — delete the whole entity (it is tombstoned) */
    $delete?: boolean
    /** remove an exact malformed identity only when it holds nothing and no
     * references point at it; generated identities cannot be pruned */
    $prune?: boolean
    /** restore verified server-owned values from this retained transaction */
    $restore?: string
    /** a saved copy holding only the components a write took values from,
     * whose entity stood on without them (./trash.ts) */
    $partial?: boolean
    /** a per-property precondition that must still hold */
    $was?: Was
    /** who is writing this entity: an entity whose bundles name nobody is
     * written by the batch's writer, the first one it names */
    $actor?: Actor
    /** when this entity's write was made, ISO-8601: its stamps and marks are
     * dated then rather than at the batch's moment, so one trusted batch can
     * land many moments' work, as a log read back in does. Refused unless the
     * caller is trusted */
    $at?: string
    /** the `$name` alias this bundle was referred to by, when the graph picked
     * its id */
    $alias?: Eid
    /** written, but not worth reporting: a bundle a plugin generated for its
     * own bookkeeping. It is patched, journaled and cascaded like any other,
     * and an entity that only quiet bundles touched is left out of what
     * `apply()` returns (see ./compose.ts) */
    $quiet?: boolean
  }
  & {
    [comp: string]:
      | Comp
      | null
      | Entity
      | Was
      | Actor
      | boolean
      | string
      | undefined
  }

/** The component name a deleted entity carries. Reading one back means the
 * entity is deleted; writing one is the long form of `$delete: true`. */
export let TOMBSTONE = 'tombstone'

/** Whether a bundle's key is something other than a component: the identity,
 * the tombstone marker, or one of the pipeline's `$` keys. */
export let reserved = (k: string): boolean =>
  k == 'entity' || k == TOMBSTONE || k[0] == '$'

/** The component patches a bundle carries, in the order they were written —
 * excluding the identity, the tombstone and the `$` keys. */
export let comps = (b: Bundle): [string, Comp | null][] => {
  let out: [string, Comp | null][] = []
  for (let k of Object.keys(b)) {
    if (!reserved(k)) out.push([k, b[k] as Comp | null])
  }
  return out
}

/** The bundles of `wanted` that say something `held` does not: a component
 * it lacks, a property with another value, or a component it holds that
 * `wanted` removes. What writing `wanted` over `held` would change, so a
 * writer that declares rows writes nothing where they already stand. A
 * bundle that only deletes says nothing here; that is its caller's to write.
 *
 * ```ts
 * let a = { entity: { eid: 'a' }, doc: { title: 'A' } }
 * unheld([a], [a, { entity: { eid: 'b' }, doc: {} }]) // [{ entity: { eid: 'b' }, doc: {} }]
 * unheld([a], [{ entity: { eid: 'a' }, doc: { title: 'B' } }]).length // 1
 * ```
 */
export let unheld = (held: Bundle[], wanted: Bundle[]): Bundle[] => {
  let by = new Map(held.map((b) => [b.entity.eid, b]))
  return wanted.filter((w) => {
    let was = by.get(w.entity.eid)
    return comps(w).some(([name, comp]) => {
      let had = was?.[name] as Comp | null | undefined
      if (comp == null) return had != null
      return !had ||
        Object.entries(comp).some(([p, v]) =>
          JSON.stringify(had[p]) != JSON.stringify(v)
        )
    })
  })
}

/** Whether a bundle deletes its entity — written either way. */
export let dead = (b: Bundle): boolean =>
  b.$delete === true || b[TOMBSTONE] != null

/** Whether a bundle gives its entity a component, rather than only removing
 * some. An entity comes into being, or back from its tombstone, only with one.
 *
 * ```ts
 * gives({ entity: { eid: 'a' }, doc: { title: 'Dune' } }) // true
 * gives({ entity: { eid: 'a' }, doc: null }) // false
 * ```
 */
export let gives = (b: Bundle): boolean => {
  for (let name of Object.keys(b)) {
    if (!reserved(name) && b[name] != null) return true
  }
  return false
}

/** Whether a whole stored row is a live entity, rather than an empty identity
 * or a tombstone. */
export let alive = (b: Bundle | undefined): b is Bundle =>
  !!b && !dead(b) && gives(b)

/** Whether a bundle raced a delete: its `$was` names a value the writer read,
 * which a tombstoned entity no longer holds. A `$was` naming only `null` read
 * nothing, and is a blind write.
 *
 * ```ts
 * raced({ entity: { eid: 'a' }, $was: { doc: { title: 'f00d' } } }) // true
 * raced({ entity: { eid: 'a' }, $was: { doc: { title: null } } }) // false
 * raced({ entity: { eid: 'a' } }) // false
 * ```
 */
export let raced = (b: Bundle): boolean =>
  Object.entries(b.$was ?? {}).some(([comp, props]) =>
    comp != TOMBSTONE && Object.values(props).some((t) => t != null)
  )

/** A bundle reporting that an entity was deleted: what `apply()` generates for
 * each entity a cascade took with it, and what a read returns for a tombstoned
 * entity. */
export let tombstoned = (entity: Entity): Bundle => ({
  entity,
  [TOMBSTONE]: {},
})

/**
 * A list of patches composed into one bundle per entity, in the order the
 * batch first named each one: the identity with whatever `num` storage
 * assigned, every component as applied, the `$alias` the caller referred to it
 * by, and no other `$` key. An entity the batch deleted comes back as
 * `{entity, tombstone: {}}`.
 *
 * ```ts
 * import { composed } from '@yaks/graph'
 *
 * let now = '2026-09-25T12:00:00.000Z'
 * composed([
 *   { entity: { eid: 'b1' }, doc: { title: 'Dune' }, $actor: { by: 'ada' } },
 *   { entity: { eid: 'b1' }, created: { at: now, by: 'ada' } },
 *   { entity: { eid: 'b1', num: 3 } },
 * ])
 * // [{ entity: { eid: 'b1', num: 3 },
 * //    doc: { title: 'Dune' }, created: { at: now, by: 'ada' } }]
 * ```
 */
export let composed = (bundles: Bundle[]): Bundle[] => {
  let { by, gone, said } = folded(bundles)
  return [...by.values()].filter((b) => said.has(b.entity.eid)).map((b) =>
    gone.has(b.entity.eid)
      ? {
        entity: b.entity,
        ...(typeof b.$alias == 'string' ? { $alias: b.$alias } : {}),
        [TOMBSTONE]: {},
      }
      : b
  )
}

// The patches folded into one bundle per entity, with the entities something
// other than a quiet bundle named and the ones deleted.
//
// The loop is the whole function, and what it returns is built before it
// starts. The first batch a graph applies can be a whole world, and V8
// compiles a function whose first call spends that long in one loop while it
// is still inside it (on-stack replacement), before any code after the loop has
// run; that code, having told the compiler nothing, sent every later call back
// out of the compiled loop.
let folded = (bundles: Bundle[]) => {
  let out = {
    by: new Map<Eid, Bundle>(),
    gone: new Set<Eid>(),
    said: new Set<Eid>(),
  }
  let { by, gone, said } = out
  for (let b of bundles) {
    let eid = b.entity.eid
    let one = by.get(eid)
    if (!one) by.set(eid, one = { entity: { eid } })
    if (!b.$quiet) said.add(eid)
    // The identity is merged rather than replaced: only the phase that created
    // it knows the `num` and its `prefix`, and only the caller's own bundle
    // carries the alias. The first number wins, with its letter, so a batch
    // spread across several stores reads the way a query over them does — a
    // num is one store's own counter, while the eid identifies the entity
    // everywhere.
    if (b.entity.num !== undefined && one.entity.num == null) {
      let { prefix } = b.entity
      one.entity = { ...one.entity, num: b.entity.num, ...prefix && { prefix } }
    }
    if (b.entity.archetype !== undefined) {
      one.entity.archetype = b.entity.archetype
    }
    if (callerAlias(b.$alias)) one.$alias = b.$alias
    if (dead(b)) gone.add(eid)
    for (let name of Object.keys(b)) {
      if (reserved(name)) continue
      let comp = b[name] as Comp | null
      let was = one[name] as Comp | null | undefined
      one[name] = comp == null ? null : was ? { ...was, ...comp } : { ...comp }
    }
  }
  return out
}

/** Accumulate unsent patches without re-reading the whole batch on each add. */
export let coalescer = (): {
  add: (bundles: Bundle[]) => void
  read: () => Bundle[]
} => {
  let clears = new Map<Eid, Bundle>()
  let values = new Map<Eid, Bundle>()
  let order = new Set<Eid>()
  let add = (bundles: Bundle[]) => {
    for (let b of bundles) {
      let eid = b.entity.eid
      order.add(eid)
      for (let [name, patch] of comps(b)) {
        if (patch == null) {
          let clear = clears.get(eid) ?? { entity: { eid } }
          clear[name] = null
          clears.set(eid, clear)
          let value = values.get(eid)
          if (value) delete value[name]
        } else {
          let value = values.get(eid) ?? { entity: { eid } }
          value[name] = { ...value[name] as Comp | undefined, ...patch }
          values.set(eid, value)
        }
      }
    }
  }
  let read = (): Bundle[] => {
    let out: Bundle[] = []
    for (let eid of order) {
      let clear = clears.get(eid)
      let value = values.get(eid)
      if (clear) out.push(clear)
      if (value && comps(value).length) out.push(value)
    }
    return out
  }
  return { add, read }
}

/** Fold unsent patches by entity and component, preserving clear-then-write. */
export let coalesced = (bundles: Bundle[]): Bundle[] => {
  let batch = coalescer()
  batch.add(bundles)
  return batch.read()
}

// Places as a reader counts them, from 1, a run of three or more said by its
// ends: [4, 5, 6, 9] is '4–6, 9'.
let places = (ns: number[]): string =>
  ns.reduce<number[][]>((runs, n) => {
    let run = runs.at(-1)
    if (run && run.at(-1)! + 1 == n) run.push(n)
    else runs.push([n])
    return runs
  }, []).map((run) =>
    run.length > 2 ? `${run[0]}–${run.at(-1)}` : run.join(', ')
  ).join(', ')

/** The graph's private alias for a bundle that names no entity, based on its
 * place in the batch so a refusal can point at it. */
export let UNNAMED = '$bundle '

/** Whether the answer should report this alias to the caller. */
export let callerAlias = (alias: unknown): alias is string =>
  typeof alias == 'string' && !alias.startsWith(UNNAMED)

let object = (b: unknown): b is Record<string, unknown> =>
  !!b && typeof b == 'object' && !Array.isArray(b)

let wrapper = (b: unknown) => {
  if (!object(b)) return
  let keys = Object.keys(b)
  let [key] = keys
  if (
    keys.length == 1 && (key == 'entities' || key == 'bundles') &&
    Array.isArray(b[key])
  ) return { key, bundles: b[key] }
}

/**
 * Validate a batch before any phase reads its eids. Pass `true` to let a
 * bundle omit `entity` and receive an eid at minting, or a predicate to
 * allow unnamed bundles carrying components that derive their own eids.
 *
 * ```ts
 * import { assertEquals, assertThrows } from '@std/assert'
 * assertThrows(
 *   () => formed([{ entity: { eid: '$a' } }, { doc: {} }, { doc: {} }]),
 *   Error,
 *   'bundles 2, 3 of 3 have no entity (bundle 2 holds doc)',
 * )
 * assertEquals(formed([{ doc: {} }], true), [
 *   { entity: { eid: '$bundle 1' }, doc: {} },
 * ])
 * let edge = { edge: { from: '$a', to: 'b' }, contains: {} }
 * assertEquals(formed([edge], (name) => name == 'edge'), [
 *   { ...edge, entity: { eid: '$bundle 1' } },
 * ])
 * ```
 */
export let formed = (
  bundles: unknown,
  create?: true | ((component: string) => boolean),
): Bundle[] => {
  if (!Array.isArray(bundles)) {
    throw new Misfit('a batch is an array of bundles')
  }
  let unnamed = (b: unknown): boolean => {
    if (!object(b)) return true
    let eid = (b as Bundle).entity?.eid
    return typeof eid != 'string' || (!eid && (b as Bundle).$prune !== true)
  }
  if (!bundles.some(unnamed)) return [...bundles]
  let used: Set<string> | undefined
  let named = bundles.map((b, i) => {
    if (!create || !object(b) || !unnamed(b)) return b
    let make = create === true
      ? !Object.hasOwn(b, 'entity') && !wrapper(b)
      : Object.keys(b).some((k) => k[0] != '$' && create(k))
    if (!make) return b
    used ??= new Set(bundles.flatMap((b) => {
      let eid = object(b) ? (b as Bundle).entity?.eid : undefined
      return typeof eid == 'string' ? [eid] : []
    }))
    let eid = UNNAMED + (i + 1)
    while (used.has(eid)) eid += ' '
    used.add(eid)
    return { ...b, entity: { ...(b as Bundle).entity, eid } }
  })
  let missing = named.flatMap((b, i) => unnamed(b) ? [i + 1] : [])
  if (missing.length) {
    let first = named[missing[0] - 1]
    let holds = first && typeof first == 'object'
      ? Object.keys(first).filter((k) => k != 'entity')
      : []
    let many = missing.length > 1
    let wrapped = !many && wrapper(first)
    let sample = { entity: { eid: '$new' }, doc: { title: 'Example' } }
    let repaired: unknown = wrapped
      ? named.flatMap((bundle, i) =>
        i + 1 == missing[0] ? wrapped.bundles : [bundle]
      )
      : first && typeof first == 'object' && !Array.isArray(first)
      ? { ...first, entity: { ...first.entity, eid: `$new${missing[0]}` } }
      : sample
    let example = wrapped ? JSON.stringify([sample]) : JSON.stringify(sample)
    try {
      let json = JSON.stringify(repaired)
      if (json.length <= 4_000) example = json
    } catch {
      // A direct JS caller can supply a non-JSON value.
    }
    throw new Misfit(
      `${many ? 'bundles' : 'bundle'} ${places(missing)} of ${named.length} ` +
        `${many ? 'have' : 'has'} no entity` +
        (holds.length
          ? ` (${many ? `bundle ${missing[0]}` : 'it'} holds ${
            holds.join(', ')
          })`
          : '') +
        `: a new entity is {entity: {eid: '$name'}}, a name you choose, one ` +
        `per entity, whose eid the graph makes and the answer gives beside ` +
        `its $alias; an existing one is its eid or name`,
      {},
      wrapped
        ? `Send this array as bundles, without the ${wrapped.key} wrapper: ${example}`
        : `Corrected bundle ${missing[0]}: ${example}`,
    )
  }
  return named
}

/** The requests `apply()` answers itself. */
export let REQUESTS: string[] = [
  '$delete',
  '$prune',
  '$restore',
  '$was',
  '$actor',
  '$at',
  '$alias',
  '$quiet',
  '$touch',
]
let requests = new Set(REQUESTS)

/**
 * Every bundle's `$` keys, checked against what this graph can answer. The
 * refusal names the request and lists the ones it has, because a caller asking
 * for something nobody registered has the wrong idea of this graph.
 */
export let requested = (bundles: Bundle[], answered: string[]): Bundle[] => {
  for (let b of bundles) {
    let alien = Object.keys(b).filter((k) =>
      k[0] == '$' && !requests.has(k) && !answered.includes(k)
    )
    if (alien.length) {
      throw new Misfit(
        `unknown request${alien.length > 1 ? 's' : ''}: ${
          alien.join(', ')
        } — this graph answers ${
          [...new Set([...REQUESTS, ...answered])].join(', ')
        }`,
      )
    }
  }
  return bundles
}

/** A whole read can omit any component. */
export type RowOf<C> = Bundle & Partial<C>

/** A projection selecting individual fields can also omit any property. */
export type FieldsOf<C> = { [K in keyof C]: Partial<C[K]> }

/** Writes may omit even required properties, clear a value with null or
 * remove a whole component. */
export type PatchOf<C> =
  & Bundle
  & {
    -readonly [K in keyof C]?:
      | { -readonly [P in keyof C[K]]?: C[K][P] | null }
      | null
  }

type Viewed<C, R> = R extends Bundle[] ? RowOf<C>[]
  : R extends Bundle ? RowOf<C>
  : R

/** Read whole components using the declarations of the graph being read.
 * Use `view<FieldsOf<C>>()` for a projection selecting individual fields.
 * A view leaves the bundle or array in place. It neither validates
 * untrusted data nor fills in absent components.
 *
 * ```ts
 * import { type Components, vocabulary } from '@yaks/vocab'
 * let doc = vocabulary({ $defs: {
 *   book: { component: true, properties: { price: { type: 'number' } } },
 * } })
 * let row = view<Components<typeof doc>>()
 * let book = row({ entity: { eid: 'b' }, book: { price: 12 } })
 * book.book?.price?.toFixed(2) // '12.00'
 * ```
 */
export let view =
  <C>(): <R extends Bundle | Bundle[] | undefined>(read: R) => Viewed<C, R> =>
  <R extends Bundle | Bundle[] | undefined>(read: R) => read as Viewed<C, R>
