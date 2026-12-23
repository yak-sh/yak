// What happened, worked out from what was committed. The bundles a client
// sends record only what to write: the same bundle patches a component that
// already existed and creates one that did not, and a cascade's casualty comes
// back as a bare tombstone with none of the components it used to carry. A
// handler needs the difference — "a post was published" is not "a post exists"
// — so this file derives it.
//
// It takes two readings. BEFORE the patches go in, `before()` reads what each
// entity in the batch carries, plus the same for everything the batch is about
// to delete (@yaks/graph's own `doomed()` walk, so the death rule is reused,
// never re-implemented). After the commit, `events()` replays the applied
// batch against that reading: a component absent before is a creation, one
// present before is a change carrying only the properties that moved, and a
// component or an entity that went is a removal, carrying that component as it
// was. That is the one thing a handler cannot read afterwards: a deleted edge
// no longer says which ends it had. A removal carries its own component and
// nothing else the entity lost, so a run kept for it never copies the rest: a
// handler that needs a deleted link's ends watches `edge` going.
//
// The reading rides forward on the batch itself, under `$before`. A `$`-key is
// not a component — `comps()` skips it, so no storage adapter ever sees it —
// which is how one phase of `apply()` passes what it learned to a later one
// without a global anywhere. The effect phase strips it back off.

import type {
  Actor,
  Ask,
  Binding,
  Bundle,
  Comp,
  Eid,
  Entity,
  Tx,
} from '@yaks/graph'
import { after } from '@yaks/fp'
import { comps, dead } from '@yaks/graph/bundle'
import { doomed, loosed } from '@yaks/graph/read'
import type { Vocab } from '@yaks/vocab'
import type { Invocation } from './invocation.ts'

/** What triggered a handler: one of the three things that can happen to a
 * component, or a pattern that is now true over what the batch committed. */
export type Kind = 'created' | 'changed' | 'removed' | 'matched' | 'started'

/**
 * One committed component change, as an effect sees it.
 *
 * `comp` is the patch as applied, which is what makes a change readable: on a
 * `created` event it is the whole birth row, on a `changed` event only the
 * properties that moved, and on a `removed` event there is nothing left to
 * carry. What went is `before` instead: the component, as it stood before the
 * commit.
 */
export type Event = {
  /** When the committed change owed this durable run, preserved across retries. */
  at?: string
  /** This execution's durable pool row. */
  run?: Eid
  /** Inputs captured when the declared match committed. */
  invocation?: Invocation
  /** what happened */
  kind: Kind
  /** the entity it happened to, with the `num` storage minted */
  entity: Entity
  /** the component's name */
  name: string
  /** Components this commit moved on the same entity, including removals. */
  touched?: string[]
  /** the properties the change carried (absent on `removed`) */
  comp?: Comp
  /** on `removed`, the entity holding the component that went, as the commit
   * found it, and no other. Absent where nothing was read before the commit
   * (a component born and removed in one batch). */
  before?: Bundle
  /** what each variable bound, for a `matched` event whose pattern named some */
  vars?: Record<string, unknown>
  /** the whole multi-entity match, including its collected members */
  binding?: Binding
  /** Who wrote the commit, as its batch signed the entity: absent for
   * automation. A run that writes on the commit's behalf (a call it asks
   * for) signs with it, `signed(bundles, event.actor)`, as a rule inside
   * the write is; what it writes unsigned is automation. */
  actor?: Actor
}

/** What each entity carried before the batch: its row, by eid. */
export type Before = Record<Eid, Bundle>

/** The key the reading rides forward on. Not a component: `$`-prefixed keys
 * are `apply()`'s pipeline, never properties, so storage never sees it. */
export let BEFORE = '$before'

// The entities this batch deletes, written either way.
let killing = (bundles: Bundle[]): Eid[] => [
  ...new Set(bundles.filter(dead).map((b) => b.entity.eid)),
]

/**
 * Read what the batch's entities — and everything that will die with them —
 * carry right now, and ride it forward on the batch. Registered on the
 * `precondition` phase, so it reads inside the transaction and before a single
 * patch has gone in.
 */
export let before = (
  vocab: Vocab,
) =>
(bundles: Bundle[], tx: Tx): Bundle[] | Promise<Bundle[]> => {
  let killed = killing(bundles)
  return after(
    killed.length ? doomed(tx, vocab, killed) : [],
    (gone) =>
      after(loosed(tx, vocab, bundles, gone), (loose) =>
        after(
          tx.get([
            ...new Set([
              ...bundles.map((b) => b.entity.eid),
              ...gone,
              ...loose,
            ]),
          ]),
          (found) => {
            let map: Before = {}
            for (let b of found) map[b.entity.eid] = b
            return bundles.map((b) => ({ ...b, [BEFORE]: map }))
          },
        )),
  )
}

/**
 * What {@link before} is about to read, declared before it reads it: every
 * entity the batch is about, and — for a delete — everything pointing at what
 * is being deleted, which is what the `doomed()` walk asks. Declared as the
 * plugin's `wants` so @yaks/graph gathers both in one pass.
 */
export let wanting = (vocab: Vocab) => (bundles: Bundle[]): Ask[] => {
  let killed = killing(bundles)
  return [
    { eids: bundles.map((b) => b.entity.eid) },
    ...(killed.length
      ? [{
        about: killed,
        comps: [...new Set(vocab.deaths('cascade').map(([c]) => c))],
      }]
      : []),
  ]
}

/**
 * Take the reading back off, so the batch a caller gets back is the batch as
 * applied and nothing else. Done in place, deliberately: `apply()` returns the
 * bundles it committed rather than what the effect phase returns, so a copy
 * made here would be a copy nobody reads. The bundles it edits are the ones
 * `before()` copied, never the caller's own.
 */
export let strip = (bundles: Bundle[]): Bundle[] => {
  for (let b of bundles) if (BEFORE in b) delete b[BEFORE]
  return bundles
}

/**
 * The committed batch, read as what happened. Replays the bundles in order
 * against the reading `before()` took: a component the entity did not carry is
 * `created` (once — a second patch for it in the same batch is a `changed`), a
 * component it did carry is `changed`, a null component or a deleted entity is
 * `removed`, one event per component the casualty carried, each carrying
 * `before`: that component, as the reading found it.
 */
export let events = (bundles: Bundle[]): Event[] => {
  let map = (bundles.find((b) => b[BEFORE])?.[BEFORE] ?? {}) as Before
  // A new entity's `num` rides back on its own bundle, so an event about the
  // entity that was just created can carry the number storage gave it.
  let nums = new Map<Eid, number>()
  for (let b of bundles) {
    if (b.entity.num != null) nums.set(b.entity.eid, b.entity.num)
  }
  let named = (e: Entity): Entity =>
    e.num != null || !nums.has(e.eid) ? e : { ...e, num: nums.get(e.eid) }
  // What each entity carries as the replay walks the batch, so the batch's own
  // earlier bundles count: created then patched is one creation, not two.
  let held = new Map<Eid, Set<string>>()
  let has = (eid: Eid): Set<string> => {
    let s = held.get(eid)
    if (!s) {
      held.set(
        eid,
        s = new Set(map[eid] ? comps(map[eid]).map(([n]) => n) : []),
      )
    }
    return s
  }
  let removed = (entity: Entity, name: string): Event => {
    let was = map[entity.eid]?.[name]
    return was == null
      ? { kind: 'removed', entity, name }
      : { kind: 'removed', entity, name, before: { entity, [name]: was } }
  }
  let out: Event[] = []
  for (let b of bundles) {
    let entity = named(b.entity)
    let carried = has(entity.eid)
    if (dead(b)) {
      for (let name of carried) out.push(removed(entity, name))
      carried.clear()
      continue
    }
    for (let [name, comp] of comps(b)) {
      if (comp == null) {
        if (carried.delete(name)) out.push(removed(entity, name))
        continue
      }
      let born = !carried.has(name)
      carried.add(name)
      out.push({ kind: born ? 'created' : 'changed', entity, name, comp })
    }
  }
  let touched = new Map<Eid, Set<string>>()
  for (let e of out) {
    let names = touched.get(e.entity.eid) ?? new Set<string>()
    names.add(e.name)
    touched.set(e.entity.eid, names)
  }
  return out.map((e) => ({ ...e, touched: [...touched.get(e.entity.eid)!] }))
}
