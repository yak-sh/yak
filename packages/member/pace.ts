// A stored component's pace is held per instrument, entity and component.
// The graph's entity stamps cannot keep these clocks: another instrument or
// an unrelated component can overwrite updated without changing this clock.
// `_pace{writes}` keeps the last accepted write of each key on its entity,
// inside the same transaction as the values it admits. Expired clocks are
// discarded on that entity's next paced write.
//
// A writer is the bundle's vouched via, whether signed in or out. All writers
// with no via share a clock on that entity's component. Authentication belongs
// to the receiving door, which replaces whatever actor the client claimed.
//
// Saying the same values again is no write and starts no clock. Clearing a
// component goes at once and leaves its clock intact; deleting the entity
// removes the clocks with it, through the graph's ordinary lifecycle.

import type { Bundle, Comp, Eid, ReadTx } from '@yaks/graph'
import { after } from '@yaks/fp'
import { composed, dead, raced } from '@yaks/graph/bundle'
import { token } from '@yaks/graph/sha256'
import { writers } from '@yaks/graph/provenance'
import { paceOf, syncOf, type Vocab } from '@yaks/vocab'

/** How often one via writes one entity’s component, in ms, by name. */
export type Paces = Record<string, number>
export type Instrument = (via: Eid) => Eid

/** A write refused for coming sooner than its component's pace. */
export class Paced extends Error {
  /**
   * @param actor the writing instrument, or `null` when no via was supplied
   * @param comp the component they wrote
   * @param pace how often one writer may write it, in ms
   * @param wait how long until they may again, in ms
   */
  constructor(
    public actor: Eid | null,
    public comp: string,
    public pace: number,
    public wait: number,
    public entity?: Eid,
  ) {
    super(
      `${comp} is written at most once every ${span(pace)} by each writer — ` +
        `${actor ?? 'a writer with no via'} may again in ${span(wait)}`,
    )
    this.name = 'Paced'
  }
}

// A span as a person reads it: `1s`, `250ms`, `1.5s`.
let span = (ms: number) =>
  ms >= 1000 ? `${+(ms / 1000).toFixed(1)}s` : `${ms}ms`

/**
 * The paces a loaded vocabulary declares on stored components. A relayed one
 * is @yaks/sync's to keep: its value never reaches a store.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * import { pacesIn } from '@yaks/member'
 * let v = loadVocab({
 *   $defs: {
 *     line: { component: true, type: 'object', pace: '1s' },
 *     spot: {
 *       component: true,
 *       type: 'object',
 *       sync: 'peers',
 *       durable: 'connection',
 *       pace: '100ms',
 *     },
 *   },
 * })
 * assertEquals(pacesIn(v), { line: 1000 })
 * ```
 */
export let pacesIn = (v: Vocab): Paces =>
  Object.fromEntries(
    v.all.flatMap((c) => {
      let pace = paceOf(v, c)
      return pace && syncOf(v, c) == 'server' ? [[c, pace]] : []
    }),
  )

// One independent clock. The ledger is read whole, never queried inside.
type Write = { comp: string; via: Eid | null; at: number }

let clocks = (row: Bundle | undefined, instrument?: Instrument): Write[] => {
  let writes = ((row?._pace as Comp | undefined)?.writes ?? []) as Write[]
  if (!instrument) return writes
  let recent = new Map<string, Write>()
  for (let write of writes) {
    let via = write.via == null ? null : instrument(write.via) ?? write.via
    let key = JSON.stringify([write.comp, via])
    if (write.at > (recent.get(key)?.at ?? -Infinity)) {
      recent.set(key, { ...write, via })
    }
  }
  return [...recent.values()]
}

// A JSON-valued property read from storage is another object, but the same
// value is still a retry. Use the graph's own value tokens for that case.
let same = (a: unknown, b: unknown) =>
  a == b ||
  typeof a == 'object' && typeof b == 'object' && token(a) == token(b)

// Whether this patch gives or changes a value; clearing goes at once.
let writes = (patch: Comp | null, held: Comp | undefined) =>
  !!patch &&
  (!held || Object.entries(patch).some(([p, v]) => !same(v, held[p])))

/**
 * Refuse writes sooner than the component's pace permits their via on that
 * entity. Append the accepted clocks as server-owned patches for the graph to
 * persist with the batch. Distinct entities, components and vias hold
 * independent clocks; all writers with no via share one on each component.
 * `now` is the moment the batch is taken, in ms.
 */
export let pacing = (
  paces: Paces,
  tx: ReadTx,
  bundles: Bundle[],
  now: number = Date.now(),
  instrument?: Instrument,
): Bundle[] | Promise<Bundle[]> => {
  if (!bundles.some((b) => Object.keys(paces).some((c) => b[c]))) {
    return bundles
  }
  let eids = [...new Set(bundles.map((b) => b.entity.eid))]
  let writer = writers(bundles)
  return after(tx.get(eids), (rows) => {
    let held = new Map(rows.map((r) => [r.entity.eid, r]))
    // A transaction writes one resulting value per component. Deletion wins,
    // and the graph swallows a patch that raced a tombstone; neither may gain
    // a clock patch that would bring a deleted entity back.
    let patches = composed(bundles.filter((b) => {
      let row = held.get(b.entity.eid)
      return !row || !dead(row) || !raced(b)
    }))
    let added: Bundle[] = []
    for (let b of patches) {
      if (dead(b)) continue
      let eid = b.entity.eid
      let row = held.get(eid)
      let wrote = writer(eid).via
      let via = wrote == null ? null : instrument?.(wrote) ?? wrote
      let recent = clocks(row, instrument)
      let next: Write[] | undefined
      for (let [comp, pace] of Object.entries(paces)) {
        if (!writes(b[comp] as Comp | null, row?.[comp] as Comp | undefined)) {
          continue
        }
        let last = recent.find((w) => w.comp == comp && w.via == via)
        let wait = last ? last.at + pace - now : 0
        if (wait > 0) throw new Paced(via, comp, pace, wait, eid)
        next ??= recent.filter((w) => w.at + (paces[w.comp] ?? 0) > now)
        next.push({ comp, via, at: now })
      }
      if (next) {
        added.push({
          entity: b.entity,
          _pace: { writes: next },
          $actor: writer(eid),
          $quiet: true,
        })
      }
    }
    return added.length ? [...bundles, ...added] : bundles
  })
}

/** The rows that ask something of the app at its owner's expense, such as a
 * transcript's line asking for a model's turn, and how often one writer may
 * add one, in ms, whichever rows they are in. */
export type Asking = {
  /** the component that makes a row one of these */
  comp: string
  /** its reference to the row it belongs to: moving it there asks again */
  within: string
  /** a component that says a row asks nothing */
  unless: string
  pace: number
}

/**
 * Refuse a batch that asks sooner than `asking.pace` after its writer's last.
 * Each ask is a row of its own, so unlike {@link pacing} the clock
 * (`_asked{at}`) is kept on the writer's instrument, or on `app` for writers
 * with no via. A batch asks within one parent at most, since each parent is
 * answered separately.
 */
export let askingPace = (
  asking: Asking,
  tx: ReadTx,
  bundles: Bundle[],
  app: Eid,
  now: number = Date.now(),
  instrument?: Instrument,
): Bundle[] | Promise<Bundle[]> => {
  let { comp, within, unless, pace } = asking
  let touched = composed(bundles).filter((b) =>
    !dead(b) && (b[comp] !== undefined || b[unless] !== undefined)
  )
  if (!touched.length) return bundles
  let writer = writers(bundles)(touched[0].entity.eid)
  let via = writer.via ? instrument?.(writer.via) ?? writer.via : null
  let clock = via ?? app
  return after(tx.get([...touched.map((b) => b.entity.eid), clock]), (rows) => {
    let held = new Map(rows.map((r) => [r.entity.eid, r]))
    // The parent a row asks in, or null where it asks nothing.
    let parent = (row: Bundle | undefined, patch: Bundle = row!) => {
      let part = (name: string) =>
        patch?.[name] === undefined ? row?.[name] : patch[name]
      if (!part(comp) || part(unless)) return null
      return String(
        (patch[comp] as Comp | undefined)?.[within] ??
          (row?.[comp] as Comp | undefined)?.[within],
      )
    }
    let asked = new Set(touched.flatMap((b) => {
      let row = held.get(b.entity.eid)
      let next = parent(row, b)
      return next && next != (row ? parent(row) : null) ? [next] : []
    }))
    if (!asked.size) return bundles
    // The writer may own the row their clock is on. Deleting it buys no asks:
    // a dead row can keep no clock, so nothing more is taken from them.
    let kept = held.get(clock)
    if (kept && dead(kept)) throw new Paced(via, comp, pace, pace, clock)
    let last = (kept?._asked as Comp | undefined)?.at
    let wait = typeof last == 'number' ? last + pace - now : 0
    if (wait > 0 || asked.size > 1) {
      throw new Paced(via, comp, pace, wait > 0 ? wait : pace)
    }
    return [...bundles, {
      entity: { eid: clock },
      _asked: { at: now },
      $actor: writer,
      $quiet: true,
    }]
  })
}
