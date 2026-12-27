// Storage keeps a recoverable copy before a destructive write, in the same
// transaction. One batch holds each entity as it first stood, including the
// rows a death cascade detaches or releases.
import { after, bites, each, pause } from '@yaks/fp'
import { durableOf, syncOf, type Vocab } from '@yaks/vocab'
import { type Bundle, type Comp, comps, dead, tombstoned } from './bundle.ts'
import { about } from './gather.ts'
import { mint } from './mint.ts'
import type { Storage, Tx } from './storage.ts'
import { Refused } from './errors.ts'
import type { ApplyOpts, Graph } from './graph.ts'
import { token } from './sha256.ts'

/** One retained transaction, including every row it removed data from. */
export type Trash = { id: string; at: string; bundles: Bundle[] }

/** A bounded archive page, or one exact retained transaction. */
export type TrashPage = {
  after?: string
  before?: Pick<Trash, 'at' | 'id'>
  id?: string
  limit?: number
}

/** Reject an invalid read window rather than accidentally selecting all history. */
export let trashLimit = (page: TrashPage): number => {
  let limit = page.limit ?? 20
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Refused('trash limit must be an integer from 1 to 100')
  }
  return limit
}

/** The ordering shared by archive discovery and its continuation cursor. */
export let trashOrder = (
  a: Pick<Trash, 'at' | 'id'>,
  b: Pick<Trash, 'at' | 'id'>,
): number => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)

/** Whether a proposed server-owned field is the archive's original value. */
export type Restored = (
  bundle: Bundle,
  component: string,
  property?: string,
) => boolean

/** Verify restore requests against this store's own archive before admission. */
export let restoreFields = async (
  storage: Storage,
  bundles: Bundle[],
): Promise<
  { matches: Restored; source: (b: Bundle) => Bundle | undefined }
> => {
  let retained = new Map<string, Bundle>()
  for (let b of bundles) {
    if (b.$restore === undefined) continue
    if (typeof b.$restore != 'string' || !storage.trash) {
      throw new Refused('restore requires an existing retained transaction')
    }
    let [entry] = await storage.trash([b.entity.eid], { id: b.$restore })
    let saved = entry?.bundles.find((row) => row.entity.eid == b.entity.eid)
    if (!saved) {
      throw new Refused(
        `${b.entity.eid} has no values in retained transaction ${b.$restore}`,
      )
    }
    retained.set(`${b.$restore}/${b.entity.eid}`, saved)
  }
  let source = (b: Bundle) => retained.get(`${b.$restore}/${b.entity.eid}`)
  let matches: Restored = (b, comp, prop) => {
    let saved = source(b)?.[comp]
    let patch = b[comp]
    if (!saved || !patch) return false
    let same = (p: string) =>
      token((saved as Record<string, unknown>)[p] ?? null) ==
        token((patch as Record<string, unknown>)[p] ?? null)
    return prop === undefined ? Object.keys(patch).every(same) : same(prop)
  }
  return { matches, source }
}

/** Wrap a storage transaction so every data removal keeps its before-image,
 * but a `book` or `discard`: a writer's own bookkeeping changes and leaves
 * with no copy kept. Removing an entity keeps all of it. Clearing a property
 * or removing a component keeps the components it took from, marked
 * `$partial`: the rest of the row still stands. A component that is a
 * process's own bookkeeping (`trash` in its vocabulary) keeps no copy of what
 * a write clears from it. Each is kept as it stood when
 * the transaction first took from it, so `keep` may be handed an entity
 * again, and its later copy replaces the earlier one of the same `id`.
 * Generated or computed properties are never manufactured into saved rows. */
export let preserving = <T extends Tx>(
  tx: T,
  vocab: Vocab,
  keep: (id: string, at: string, bundles: Bundle[]) => void | Promise<void>,
): T => {
  let id: string, at: string
  let held = new Map<string, Bundle>()
  // A component this process alone holds, and not for good (a page's UI
  // state, what it generated), goes with the process: there is nothing to
  // recover it into, and keeping it would grow without end.
  let passing = (c: string): boolean =>
    !!vocab.comp(c) && syncOf(vocab, c) == 'none' &&
    durableOf(vocab, c) != 'forever'
  let clears = (value: Comp | null): boolean =>
    value == null || Object.values(value).some((v) => v === null)
  let took = (old: Comp | null | undefined, value: Comp | null): boolean =>
    old != null &&
    (value == null ||
      Object.entries(value).some(([p, v]) => v === null && old[p] != null))
  // The stored values of a row's components, or of those named.
  let stored = (b: Bundle, names?: string[]) =>
    Object.fromEntries(
      comps(b).filter(([c]) =>
        !vocab.comp(c)?.computed && !passing(c) &&
        (!names || names.includes(c))
      ).map(([c, row]) => [
        c,
        Object.fromEntries(
          Object.entries(row ?? {})
            .filter(([p]) => !vocab.prop(c, p)?.computed),
        ),
      ]),
    )
  let first = (eid: string) => {
    let had = held.get(eid)
    return had ? Object.fromEntries(comps(had)) : {}
  }
  let put = (saved: Bundle[]) => {
    if (!saved.length) return
    for (let b of saved) held.set(b.entity.eid, b)
    id ??= mint()
    at ??= new Date().toISOString()
    return keep(id, at, saved)
  }
  let whole = (eids: string[]) => {
    let wanted = [...new Set(eids)].filter((eid) => {
      let had = held.get(eid)
      return !had || had.$partial
    })
    if (!wanted.length) return
    return after(tx.get(wanted), (rows) =>
      put(
        rows.filter((b) =>
          !dead(b) && (comps(b).length || held.has(b.entity.eid))
        ).map((b) => ({
          entity: b.entity,
          ...stored(b),
          ...first(b.entity.eid),
        })),
      ))
  }
  let parts = (patches: Bundle[]) => {
    let asked = new Map<string, [string, Comp | null][]>()
    for (let b of patches) {
      let had = held.get(b.entity.eid)
      if (had && !had.$partial) continue
      let some = comps(b).filter(([c, value]) =>
        clears(value) && vocab.comp(c)?.trash && !had?.[c]
      )
      if (!some.length) continue
      asked.set(b.entity.eid, [...asked.get(b.entity.eid) ?? [], ...some])
    }
    if (!asked.size) return
    let names = [...new Set([...asked.values()].flat().map(([c]) => c))]
    return after(
      tx.get([...asked.keys()], names),
      (rows) =>
        put(rows.flatMap((b): Bundle[] => {
          if (dead(b)) return []
          let taken = stored(
            b,
            (asked.get(b.entity.eid) ?? []).filter(([c, value]) =>
              took(b[c] as Comp | undefined, value)
            ).map(([c]) => c),
          )
          return Object.keys(taken).length
            ? [{
              entity: b.entity,
              $partial: true,
              ...first(b.entity.eid),
              ...taken,
            }]
            : []
        })),
    )
  }
  return {
    ...tx,
    patch: (bundles: Bundle[]) =>
      after(parts(bundles), () => tx.patch(bundles)),
    remove: (entities) =>
      after(whole(entities.map((e) => e.eid)), () => tx.remove(entities)),
    book: tx.book ?? tx.patch,
    discard: tx.discard ?? tx.remove,
  } as T
}

/** Report changes made while choosing where retained data can return. */
export type RestoreOpts = { notice?: (text: string) => void }

/** Restore a retained transaction without replacing later values on survivors.
 * The caller supplies the same authority it uses for ordinary graph writes. */
export let restoring = async (
  graph: Graph,
  entry: Trash | Trash[],
  opts: RestoreOpts = {},
): Promise<Bundle[]> => {
  let entries = Array.isArray(entry) ? entry : [entry]
  let sources = new Map<string, { id: string; bundle: Bundle }>()
  for (let saved of entries) {
    for (let b of saved.bundles) {
      // What an entity's removal kept is all of it; a partial copy fills in
      // only where nothing else was given.
      let had = sources.get(b.entity.eid)?.bundle
      if (!had || had.$partial && !b.$partial) {
        sources.set(b.entity.eid, { id: saved.id, bundle: b })
      }
    }
  }
  let bundles = [...sources.values()].map((s) => s.bundle)
  for (let plugin of graph.plugins) {
    if (!plugin.restore) continue
    let restored = await plugin.restore(graph, bundles)
    bundles = restored.bundles
    for (let notice of restored.notices ?? []) opts.notice?.(notice)
  }
  let current = new Map(
    (await graph.get(bundles.map((b) => b.entity.eid)))
      .map((b) => [b.entity.eid, b]),
  )
  let patches = bundles.flatMap((saved): Bundle[] => {
    let from = sources.get(saved.entity.eid)
    let source = from?.id
    // A plugin may allocate a new generated identity (a renamed alias key).
    // Its system metadata belongs to the new row, while retained rows keep
    // their verified original metadata.
    if (!source) {
      saved = {
        entity: saved.entity,
        ...Object.fromEntries(
          comps(saved).flatMap(([c, row]) => {
            let fields = Object.entries(row ?? {}).filter(([p]) =>
              !graph.vocab.prop(c, p)?.stamped
            )
            return fields.length || !Object.keys(row ?? {}).length
              ? [[c, Object.fromEntries(fields)]]
              : []
          }),
        ),
      }
    }

    let now = current.get(saved.entity.eid)
    if (!now || dead(now)) {
      // Part of a row cannot stand in for one deleted since.
      if (from?.bundle.$partial) {
        opts.notice?.(
          `${saved.entity.eid} was deleted since; restore its deletion instead.`,
        )
        return []
      }
      return [{
        ...saved,
        ...source ? { $restore: source } : {},
        $was: now
          ? { tombstone: { '': token({}) } }
          : { entity: { eid: null } },
      }]
    }
    let patch: Bundle = {
      entity: { eid: saved.entity.eid },
      ...source ? { $restore: source } : {},
    }
    let was: NonNullable<Bundle['$was']> = {}
    for (let [comp, row] of comps(saved)) {
      if (row == null) continue
      let held = now[comp] as Record<string, unknown> | undefined
      let missing = Object.fromEntries(
        Object.entries(row).filter(([p]) => held?.[p] == null),
      )
      if (!held || Object.keys(missing).length) {
        patch[comp] = held ? missing : row
        was[comp] = held
          ? Object.fromEntries(
            Object.keys(row).map((p) => [p, token(held?.[p] ?? null)]),
          )
          : { '': null }
      }
    }
    if (!comps(patch).length) return []
    patch.$was = was
    return [patch]
  })
  return patches
}

/** Apply a retained transaction through the graph under the caller's authority. */
export let restoreTrash = async (
  graph: Graph,
  entry: Trash | Trash[],
  opts: ApplyOpts & RestoreOpts = {},
): Promise<Bundle[]> => {
  let { notice, ...apply } = opts
  let patches = await restoring(graph, entry, { notice })
  return patches.length ? await graph.apply(patches, apply) : []
}

export { counted, readDeletions, readTrash, unlisted } from './trash-read.ts'

/** Erase exact entities' saved copies after a person chose permanent purge,
 * or for an intentional security redaction. Ordinary deletion never calls it.
 * Unrelated rows in a shared transaction or trash group remain recoverable. */
export let purgeEntities = (
  graph: Graph,
  eids: string[],
): void | Promise<void> => {
  let targets = new Set(eids)
  if (!targets.size) return
  let removed: Bundle[] = []
  let saved = (cursor?: string): void | Promise<void> => {
    if (!graph.storage.trash) return
    return after(
      graph.storage.trash(eids, { limit: 100, after: cursor }),
      (page) => {
        removed.push(
          ...page.flatMap((t) =>
            t.bundles.filter((b) => targets.has(b.entity.eid))
          ),
        )
        if (page.length == 100) {
          return saved(page.at(-1)!.id)
        }
      },
    )
  }
  let append = (values: Bundle[] | void): void => {
    removed.push(...values ?? [])
  }
  return graph.storage.tx(() =>
    after(graph.storage.get(eids), (live) => {
      removed.push(...live)
      let steps: (() => void | Promise<void>)[] = [
        () => saved(),
        () => after(graph.storage.purgeHistory?.(eids), append),
        ...graph.plugins.map((plugin) => () =>
          after(plugin.purge?.(graph, eids), append)
        ),
        () => graph.storage.purgeTrash?.(eids),
        ...graph.plugins.map((plugin) => () => plugin.purged?.(graph, removed)),
      ]
      return each(steps, undefined as void, (_v, step) => step())
    })
  )
}

// A read, a delete or a purge of what fell names at most this many entities.
let SOME = 50

let idOf = (value: unknown): string =>
  typeof value == 'string'
    ? value
    : (value as { eid?: string } | null | undefined)?.eid ?? ''

/** Every entity a declared `cascade` takes with these, nearest first. A
 * delete's own cascade leaves server-owned references to server code
 * (@yaks/vocab `deaths`), so what holds one outlives its target unless it is
 * named here. What `plan` moves elsewhere in the same commit stays. */
export let falling = async (
  graph: Graph,
  seeds: string[],
  plan: Bundle[] = [],
): Promise<string[]> => {
  let { vocab } = graph
  let refs = vocab.refProps()
    .filter(([comp, prop]) => vocab.prop(comp, prop)?.death == 'cascade')
  let planned = new Map<string, Bundle>()
  for (let b of plan) {
    planned.set(b.entity.eid, { ...planned.get(b.entity.eid), ...b })
  }
  let named = (b: Bundle, comp: string, prop: string) => {
    let to = planned.get(b.entity.eid)?.[comp] as Comp | null | undefined
    let held = b[comp] as Comp | null | undefined
    return to === null ? '' : idOf(to && prop in to ? to[prop] : held?.[prop])
  }
  let seen = new Set(seeds), out: string[] = []
  for (let front = [...seen]; front.length;) {
    let next: string[] = []
    for (let some of bites(front, SOME)) {
      let targets = new Set(some)
      for (let names of bites([...new Set(refs.map(([c]) => c))], SOME)) {
        let props = refs.filter(([c]) => names.includes(c))
        for (let b of await about(graph.storage, vocab, some, names)) {
          let { eid } = b.entity
          if (seen.has(eid) || dead(b)) continue
          if (!props.some(([c, p]) => targets.has(named(b, c, p)))) continue
          seen.add(eid)
          next.push(eid)
        }
      }
    }
    out.push(...next)
    front = next
  }
  return out
}

/** Remove for good what a declared `cascade` still ties to those of `eids`
 * that are gone: the rows {@link falling} finds, their saved copies and their
 * history. It works a page at a time, the farthest first, so one cut off is
 * finished by asking again, and what else waits on the store runs between
 * pages. An entity still standing takes nothing with it. */
export let purgeFallen = async (
  graph: Graph,
  eids: string[],
): Promise<void> => {
  let gone = new Set(eids)
  for (let some of bites(eids, SOME)) {
    for (let b of await graph.get(some)) {
      if (!dead(b) && comps(b).length) gone.delete(b.entity.eid)
    }
  }
  let fell = (await falling(graph, [...gone])).reverse()
  for (let some of bites(fell, SOME)) {
    let applied = await graph.apply(
      some.map((eid) => tombstoned({ eid })),
      { trusted: true },
    )
    let went = applied.filter(dead).map((b) => b.entity.eid)
    await purgeEntities(graph, [...new Set([...some, ...went])])
    await pause(0)
  }
}
