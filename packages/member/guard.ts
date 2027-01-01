// The write check, as a @yaks/graph hook.
//
// It runs at `precondition` — inside the transaction, before a single row has
// moved — for the same reason the `$was` guard does: a check that reads after
// the write is checking its own work. Throwing here rolls the whole transaction
// back, so a batch is admitted entirely or not at all, and there is
// no half-written state for the caller to reconcile.
//
// It asks four questions, in this order:
//
//   1. May this principal write this app at all? (`open` mode, or owner/editor)
//   2. Do the bundles touch a component that asks a floor of its own? The
//      access rows ask owner, always; the vocabulary declares the rest
//      (`floor`, keywords.ts), and so may the program installing the guard
//      (`floors`).
//   3. Is the principal in only because the app is `open`? Then it adds rows,
//      changes the rows it wrote, answers a stored reference's request with a
//      declared companion mark (`permit`), and puts a row the program keeps
//      `within` its parent only inside a parent of its own.
//   4. Does a bundle write a component sooner than its `pace` lets this writer
//      (pace.ts)?
//
// None of them is a new level. They are the rules that an editor writes the
// app's data and does not hand out permissions, that a shop's prices are its
// editors' however open its guest book is, that a chat takes lines only from
// people signed in, that a visitor signs the guest book without erasing it, and
// that nobody fills it faster than the rest can read. They matter most on an
// `open` app, where the first question admits everybody: without them, a
// visitor invited to sign could rewrite the roster and lock the owner out, set
// the price of everything to a cent, delete every entry but their own, or push
// everyone else's out of sight.
//
// A row is the principal's own when its `created.by` names them, or when it is
// them. Without a `created.by`, a row belongs to the `created.via` that made
// it. A caller with neither identity owns nothing, so it only adds. A bundle
// that changes nothing — every property it names already holds that value —
// is nobody's business, which lets the same bytes be uploaded twice.
//
// The principal is whatever `$actor` the bundles carry. An HTTP layer replaces
// that field with the identity it authenticated before calling `apply()`
// (@yaks/api `signed`). Bundles with no `$actor` act as nobody — allowed on an
// `open` app, refused everywhere else — which is what an anonymous visitor
// should get.

import type { Actor, Ask, Bundle, Comp, Eid, Hook, Tx } from '@yaks/graph'
import { after } from '@yaks/fp'
import { actorOf as writerOf } from '@yaks/graph/provenance'
import { comps, dead } from '@yaks/graph/bundle'
import type { Vocab } from '@yaks/vocab'
import { GOVERNED, GRANT, MEMBER } from './comp.ts'
import { owns } from './owns.ts'
import { levelOn, modeOn, type Viewer, type Where } from './policy.ts'
import { Denied } from './deny.ts'
import { floorsIn, type Permits, permitsIn } from './keywords.ts'
import {
  type Asking,
  askingPace,
  type Instrument,
  pacesIn,
  pacing,
} from './pace.ts'
import {
  edits,
  type Floor,
  type Floors,
  type Level,
  stands,
  writes,
} from './words.ts'

/** Which app a guard decides for, and whose roster governs it. */
export type Guard = Where & {
  /** the app this graph holds — its `access` mode decides a write by a
   * principal that holds no level */
  app: Eid
  /** the vocabulary the graph was loaded with, whose components' declared
   * `floor` and `permit` (registered with `memberKeywords`) and `pace` hold here */
  vocab: Vocab
  /** components that ask a floor of their own besides the ones the vocabulary
   * declares — `{ product: 'editor' }` keeps a shop's prices its editors' on
   * an `open` app, and wins over a declared one. The access rows ask `owner`
   * whatever either says. */
  floors?: Floors
  /** components a principal holding no writing level writes only inside a row
   * of its own, each named with the reference to that row: `{ entry:
   * 'session' }` keeps an `open` app's visitor writing lines in their own
   * transcripts, where a line in someone else's would ask for a model's turn
   * at the account's expense. A row created in the same batch is the
   * principal's own. */
  within?: Record<string, string>
  /** a reference a principal below `floor` may point only at what `admits`
   * says: `{ comp: 'call', prop: 'to', floor: 'editor', admits }` keeps an
   * `open` app's visitor to calling the app's own commands, where a stored call
   * to a tool of the platform's would act with its answer unchecked. */
  naming?: {
    comp: string
    prop: string
    floor: Floor
    admits: (eid: Eid) => boolean
  }
  /** how often a principal holding no writing level may add a row that asks
   * something at the account's expense, by its instrument across every row */
  asking?: Asking
  /** Current standing vouched by the receiving boundary. Null is an
   * authoritative absence; undefined asks the stored roster. */
  level?: (who: Viewer, writer: Actor) => Level | null | undefined
  /** Let an instrument with a vouched writing level satisfy a `person` write
   * floor. Only enable this in a store private to that instrument. */
  instrumentFloor?: boolean
  /** Canonical identity of a vouched instrument, including stored identities
   * retained while a host migrates its attribution. Defaults to exact eids. */
  instrument?: Instrument
  /** whether a writer the mode refuses writes by rows a query names, which
   * the roles plugin holds them to (a pass, ./passes.ts). Such a writer still
   * stands on no floor above its own level. */
  named?: (writer: Actor) => boolean
  /** the time pace is kept by, in ms (default: `Date.now`) */
  now?: () => number
}

/** The principal a signed transaction acts as: every bundle in it was signed by
 * the same HTTP layer, so the first one carrying an `$actor` settles it for all
 * of them. */
export let actorOf = (bundles: Bundle[]): Viewer => {
  for (let b of bundles) {
    let by = b.$actor?.by
    if (by) return by
  }
  return null
}

let OWNED: Floors = Object.fromEntries(GOVERNED.map((c) => [c, 'owner']))

// Every floor a guard holds: the vocabulary's, the program's over them, and
// the access rows' over both.
let held = (where: Guard): Floors => ({
  ...floorsIn(where.vocab),
  ...where.floors,
  ...OWNED,
})

// The first component these bundles touch whose floor this principal, holding
// this level, does not stand on.
let short = (
  floors: Floors,
  who: Viewer,
  level: Level | null,
  bundles: Bundle[],
): string | undefined => {
  for (let b of bundles) {
    for (let [name] of comps(b)) {
      let f = floors[name]
      if (f && !stands(who, level, f)) return name
    }
  }
}

// Theirs: the person owns their entity and bylined rows; an unbylined row
// belongs only to the instrument that made it.
let mine = (
  row: Bundle,
  who: Viewer,
  via: Eid | undefined,
  instrument: Instrument,
) => {
  let created = row.created as Comp | undefined
  return !!who && row.entity.eid == who ||
    owns({
      by: typeof created?.by == 'string' ? created.by : null,
      via: typeof created?.via == 'string' ? instrument(created.via) : null,
    }, { by: who, via: via ? instrument(via) : null })
}

// Nothing this bundle says differs from the row it names.
let idle = (b: Bundle, row: Bundle) =>
  dead(b) ? dead(row) : comps(b).every(([name, comp]) => {
    let held = row[name] as Comp | null | undefined
    if (!comp) return held == null
    return !!held && Object.entries(comp).every(([prop, v]) => held[prop] == v)
  })

// The parents the bundles put a kept row in, as their patches or stored rows
// name them, must be the principal's own; one not stored yet is being made here.
let inside = (
  tx: Tx,
  who: Viewer,
  app: Eid,
  bundles: Bundle[],
  via: Eid | undefined,
  within: Record<string, string>,
  instrument: Instrument,
) => {
  let kept = bundles.filter((b) =>
    !dead(b) && Object.keys(within).some((c) => b[c] !== undefined)
  )
  if (!kept.length) return bundles
  return after(tx.get([...new Set(kept.map((b) => b.entity.eid))]), (rows) => {
    let held = new Map(rows.map((r) => [r.entity.eid, r]))
    let parents = new Set(
      kept.flatMap((b) =>
        Object.entries(within).flatMap(([c, prop]) => {
          if (b[c] === null) return []
          let ref = (b[c] as Comp | undefined)?.[prop] ??
            (held.get(b.entity.eid)?.[c] as Comp | undefined)?.[prop]
          return typeof ref == 'string' ? [ref] : []
        })
      ),
    )
    return after(parents.size ? tx.get([...parents]) : [], (rows) => {
      if (rows.some((r) => !mine(r, who, via, instrument))) {
        throw new Denied(who, app, 'editor')
      }
      return bundles
    })
  })
}

// A principal the mode admits and no level does: new rows, and its own.
let adding = (
  tx: Tx,
  who: Viewer,
  app: Eid,
  bundles: Bundle[],
  via: Eid | undefined,
  permits: Permits,
  instrument: Instrument,
) =>
  after(tx.get([...new Set(bundles.map((b) => b.entity.eid))]), (rows) => {
    let held = new Map(rows.map((r) => [r.entity.eid, r]))
    let foreign = bundles.filter((b) => {
      let row = held.get(b.entity.eid)
      if (!row || mine(row, who, via, instrument) || idle(b, row)) return false
      if (dead(b) || dead(row)) throw new Denied(who, app, 'editor')
      return true
    })
    if (!foreign.length) return bundles
    // Read referenced owners once, from stored requests rather than incoming
    // patches. Every bundle is still checked, so a second patch cannot rebind
    // or delete a request beside its permitted mark.
    let targets = new Set<Eid>()
    let refs = (row: Bundle, mark: string): Eid[] =>
      Object.entries(permits).flatMap(([comp, marks]) => {
        let ref = (row[comp] as Comp | undefined)?.[marks[mark]]
        return typeof ref == 'string' ? [ref] : []
      })
    for (let b of foreign) {
      let row = held.get(b.entity.eid)!
      for (let [name] of comps(b)) {
        for (let eid of refs(row, name)) targets.add(eid)
      }
    }
    return after(targets.size ? tx.get([...targets]) : [], (rows) => {
      let owners = new Map(rows.map((r) => [r.entity.eid, r]))
      for (let b of foreign) {
        let row = held.get(b.entity.eid)!
        let allowed = comps(b).every(([name, patch]) =>
          refs(row, name).some((eid) => {
            let target = owners.get(eid)
            return !!target && !dead(target) &&
              mine(target, who, via, instrument) &&
              (patch === null || !row[name] ||
                idle({ entity: b.entity, [name]: patch }, row))
          })
        )
        if (!allowed) throw new Denied(who, app, 'editor')
      }
      return bundles
    })
  })

/**
 * Everything the permission check is about to read, declared before it reads
 * any of it: the app (its mode decides for a principal with no level), the
 * principal's own entity (a share link's bearer is a grant), everything filed
 * about the principal — their membership rows, their grants — and the rows the
 * bundles name, whose byline says whose they are. @yaks/graph fetches these in
 * one gather; companion permissions then read the stored reference targets in
 * one additional batch.
 */
export let wanting = (where: Guard) => (bundles: Bundle[]): Ask[] => {
  if (!bundles.length) return []
  let who = actorOf(bundles)
  let level = where.level?.(who, writerOf(bundles))
  let eids = bundles.map((b) => b.entity.eid)
  if (!writes(level ?? null)) eids.push(where.app)
  if (level !== undefined) return [{ eids }]
  return who
    ? [{ eids: [...eids, who] }, { about: [who], comps: [GRANT, MEMBER] }]
    : [{ eids }]
}

/**
 * The `precondition` hook: refuse bundles this principal may not write.
 * Registered by {@link https://jsr.io/@yaks/member/doc/~/members | members};
 * exported on its own for a graph that wants the check without this package's
 * components.
 */
export let guarding = (where: Guard): Hook => {
  let floors = held(where)
  let floored = Object.keys(floors).filter((name) => where.vocab.comp(name))
  let permits = permitsIn(where.vocab)
  let paces = pacesIn(where.vocab)
  let instrument = where.instrument ?? ((via: Eid) => via)
  let within = where.within ?? {}
  let now = where.now ?? Date.now
  if (Object.keys(paces).length && !where.vocab.comp('_pace')) {
    throw new Error('stored pacing needs memberDoc in the graph vocabulary')
  }
  if (where.asking && !where.vocab.comp('_asked')) {
    throw new Error('paced asking needs memberDoc in the graph vocabulary')
  }
  return (bundles, tx) => {
    if (!bundles.length) return bundles
    let who = actorOf(bundles)
    let writer = writerOf(bundles)
    let vouched = where.level?.(who, writer)
    return after(
      vouched === undefined ? levelOn(tx, who, where.app, where) : vouched,
      (level) =>
        after(
          writes(level) ? null : modeOn(tx, where.app),
          (mode) => {
            let named = !writes(level) && !edits(mode!, level)
            if (named && !where.named?.(writer)) {
              throw new Denied(who, where.app, 'editor')
            }
            let principal = who ?? (where.instrumentFloor &&
                writes(vouched ?? null)
              ? writer.via ?? null
              : null)
            let comp = short(floors, principal, level, bundles)
            if (comp) {
              throw new Denied(who, where.app, floors[comp], 'write', comp)
            }
            let { naming } = where
            if (naming && !stands(principal, level, naming.floor)) {
              for (let b of bundles) {
                let to = (b[naming.comp] as Comp | null | undefined)
                  ?.[naming.prop]
                if (to != null && !naming.admits(String(to))) {
                  throw new Denied(
                    who,
                    where.app,
                    naming.floor,
                    'write',
                    naming.comp,
                  )
                }
              }
            }
            let via = writer.via
            let deleted = bundles.filter(dead).map((b) => b.entity.eid)
            let protectedComps = deleted.length
              ? floored.filter((name) =>
                !stands(principal, level, floors[name])
              )
              : []
            return after(
              protectedComps.length ? tx.get(deleted, protectedComps) : [],
              (rows) => {
                let comp = short(floors, principal, level, rows)
                if (comp) {
                  throw new Denied(who, where.app, floors[comp], 'write', comp)
                }
                return after(
                  writes(level) ? bundles : after(
                    inside(
                      tx,
                      who,
                      where.app,
                      bundles,
                      via,
                      within,
                      instrument,
                    ),
                    (b) =>
                      after(
                        named ? b : adding(
                          tx,
                          who,
                          where.app,
                          b,
                          via,
                          permits,
                          instrument,
                        ),
                        (b) =>
                          where.asking
                            ? askingPace(
                              where.asking,
                              tx,
                              b,
                              where.app,
                              now(),
                              where.instrument,
                            )
                            : b,
                      ),
                  ),
                  (b) => pacing(paces, tx, b, now(), where.instrument),
                )
              },
            )
          },
        ),
    ) as Bundle[] | Promise<Bundle[]>
  }
}
