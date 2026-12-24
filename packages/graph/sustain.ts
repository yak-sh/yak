// What a reference keeps alive. A `death` word says what becomes of the entity
// holding a reference when its target dies; `sustains: true` says the other
// direction: the target exists only while something points at it through the
// property. A household with nobody in it is the case it was made for.
//
//   the last such reference goes  the target is deleted, and its own death
//                                 rules run
//   one arrives at a deleted one  the target comes back as its trash copy
//                                 held it, with what its death cascaded to
//
// Both are settled once, inside the transaction, after everything the batch
// wrote and everything its deaths took: a batch that moves two people between
// two homes never sees either home empty halfway. A target nothing has ever
// pointed at is left alone, since only a reference that went asks the question.
//
// Only a graph holding every reference can answer it, so a page that is part
// of a server's graph leaves it to the server (./graph.ts `partial`).

import { after, each } from '@yaks/fp'
import { and, eq, limit, list, or } from '@yaks/query'
import { sustainers, type Vocab } from '@yaks/vocab'
import type { Bundle, Comp, Eid } from './bundle.ts'
import { alive, dead, tombstoned } from './bundle.ts'
import { cascade, doomed } from './cascade.ts'
import { type State, state } from './state.ts'
import type { Storage, Tx } from './storage.ts'

type Maybe<T> = T | Promise<T>
type Pair = [comp: string, prop: string]

let known = new WeakMap<Vocab, Pair[]>()
let pairsOf = (vocab: Vocab): Pair[] => {
  let pairs = known.get(vocab)
  if (!pairs) {
    pairs = sustainers(vocab).map((p): Pair => [p.comp, p.prop])
    known.set(vocab, pairs)
  }
  return pairs
}

let namesOf = (pairs: Pair[]) => [...new Set(pairs.map(([c]) => c))]
let uniq = (eids: Eid[]) => [...new Set(eids)]

// The value of one reference property on a bundle, or null.
let at = (b: Bundle | undefined, [comp, prop]: Pair): Eid | null => {
  let v = (b?.[comp] as Comp | null | undefined)?.[prop]
  return v == null ? null : String(v)
}
let targets = (b: Bundle, pairs: Pair[]): Eid[] =>
  pairs.flatMap((p) => at(b, p) ?? [])

// Whether a patch says anything of the property: its value, or that the
// component is gone.
let says = (b: Bundle, [comp, prop]: Pair): boolean =>
  b[comp] === null || b[comp] !== undefined && prop in (b[comp] as Comp)

/** The entities a batch may delete by letting go of them: what the rows it
 * writes or deletes (`gone`) sustain, and everything that would die with
 * those. Which of them do die is known only once the batch is written, so a
 * plugin that must read a casualty before it goes reads all of these. */
export let loosed = (
  tx: Tx,
  vocab: Vocab,
  bundles: Bundle[],
  gone: Eid[],
): Maybe<Eid[]> => {
  let pairs = pairsOf(vocab)
  if (!pairs.length) return []
  let found = new Set<Eid>()
  let next = (front: Eid[]): Maybe<Eid[]> =>
    !front.length
      ? [...found]
      : after(tx.get(front, namesOf(pairs)), (rows) => {
        let more = uniq(rows.flatMap((b) => targets(b, pairs)))
          .filter((e) => !found.has(e) && !gone.includes(e))
        if (!more.length) return [...found]
        return after(doomed(tx, vocab, more), (all) => {
          let fresh = all.filter((e) => !found.has(e))
          for (let e of fresh) found.add(e)
          return next(fresh)
        })
      })
  return next(uniq([
    ...gone,
    ...bundles.filter((b) => pairs.some((p) => says(b, p)))
      .map((b) => b.entity.eid),
  ]))
}

// The rows of one retained transaction that return with `eid`: its own, and
// each one a `cascade` reference had die with it.
let returning = (vocab: Vocab, rows: Bundle[], eid: Eid): Bundle[] => {
  let props = vocab.deaths('cascade')
  let back = new Set([eid])
  for (let size = 0; size != back.size;) {
    size = back.size
    for (let b of rows) {
      if (targets(b, props).some((e) => back.has(e))) back.add(b.entity.eid)
    }
  }
  return rows.filter((b) => back.has(b.entity.eid))
}

/** A transaction watched for the sustaining references its writes take and
 * give, and the step that settles them. */
export type Sustained = {
  tx: Tx
  /** Delete what nothing sustains any more and bring back what something does
   * again, to a fixed point. `held` is the gathered transaction, so what
   * returns is seen by the phases after this one. */
  settle: (bundles: Bundle[], st: State, held: Tx) => Maybe<Bundle[]>
}

/** Watch `tx` where the vocabulary declares a sustaining reference; nothing
 * where it declares none. */
export let sustaining = (
  below: Tx,
  vocab: Vocab,
  storage: Pick<Storage, 'trash'>,
): Sustained | undefined => {
  let pairs = pairsOf(vocab)
  if (!pairs.length) return
  let names = namesOf(pairs)
  let left = new Set<Eid>()
  let came = new Set<Eid>()
  let wrote = new Set<Eid>()

  let tx: Tx = {
    ...below,
    patch: (bundles) => {
      for (let b of bundles) wrote.add(b.entity.eid)
      let mine = bundles.filter((b) => pairs.some((p) => says(b, p)))
      if (!mine.length) return below.patch(bundles)
      return after(
        below.get(uniq(mine.map((b) => b.entity.eid)), names),
        (rows) => {
          let was = new Map(rows.map((b) => [b.entity.eid, b]))
          for (let b of mine) {
            for (let p of pairs.filter((p) => says(b, p))) {
              let from = at(was.get(b.entity.eid), p), to = at(b, p)
              if (from == to) continue
              if (from) left.add(from)
              if (to) came.add(to)
            }
          }
          return below.patch(bundles)
        },
      )
    },
    remove: (entities) => {
      let eids = entities.map((e) => e.eid)
      for (let e of eids) wrote.add(e)
      return after(below.get(eids, names), (rows) => {
        for (let b of rows) for (let e of targets(b, pairs)) left.add(e)
        return below.remove(entities)
      })
    },
  }

  // Whether anything live points at `eid`. One row answers it, but an adapter
  // that overlays pending writes on a committed read may drop any row this
  // batch wrote, so the window leaves room for all of them.
  let stands = (eid: Eid): Maybe<boolean> =>
    after(
      below.read(
        and(
          or(...pairs.map(([c, p]) => eq(`${c}.${p}`, list(eid)))),
          limit(wrote.size + 1),
        ),
        { unordered: true },
        names,
      ),
      (rows) => rows.some((b) => targets(b, pairs).includes(eid)),
    )
  let standing = (eids: Eid[]) =>
    each(
      eids,
      new Set<Eid>(),
      (out, eid) => after(stands(eid), (yes) => yes ? out.add(eid) : out),
    )

  let die = (eids: Eid[], st: State): Maybe<Bundle[]> => {
    if (!eids.length) return []
    let step = state()
    step.killed.push(...eids)
    return after(
      cascade(eids.map((eid) => tombstoned({ eid })), tx, vocab, step),
      (out) => {
        st.killed.push(...step.killed)
        return out
      },
    )
  }

  let revive = (eid: Eid, st: State, held: Tx): Maybe<Bundle[]> =>
    after(storage.trash?.([eid]) ?? [], (entries) => {
      // Only what a deletion saved is a whole row to bring back.
      let deleted = entries.map((t) => t.bundles.filter((b) => !b.$partial))
        .find((rows) => rows.some((b) => b.entity.eid == eid))
      if (!deleted) return []
      let saved = returning(vocab, deleted, eid)
      let props = vocab.deaths('cascade')
      let near = uniq(
        saved.flatMap((b) => [b.entity.eid, ...targets(b, props)]),
      )
      return after(held.get(near), (now) => {
        let died = (e: Eid) => st.killed.includes(e)
        let graves = new Set(
          now.map((b) => b.entity.eid).filter((e, i) =>
            dead(now[i]) || died(e)
          ),
        )
        let back = new Set(saved.map((b) => b.entity.eid))
        // One that also exists only about something still deleted stays gone.
        let rows = saved.filter((b) =>
          graves.has(b.entity.eid) && !died(b.entity.eid) &&
          (b.entity.eid == eid ||
            targets(b, props).every((e) => back.has(e) || !graves.has(e)))
        ).map((b): Bundle => ({ ...b, entity: { eid: b.entity.eid } }))
        let eids = rows.map((b) => b.entity.eid)
        for (let e of eids) st.touched.add(e)
        return after(
          held.revive(eids),
          () => after(held.patch(rows), () => rows),
        )
      })
    })

  let settle: Sustained['settle'] = (bundles, st, held) => {
    // What this batch deleted stays deleted, whatever else it says.
    let open = (eids: Set<Eid>) =>
      [...eids].filter((e) => !st.killed.includes(e))
    let going = open(left), coming = open(came)
    left.clear()
    came.clear()
    if (!going.length && !coming.length) return bundles
    return after(held.get(uniq([...going, ...coming])), (rows) => {
      let of = new Map(rows.map((b) => [b.entity.eid, b]))
      let ends = going.filter((e) => alive(of.get(e)))
      let back = coming.filter((e) => of.has(e) && dead(of.get(e)!))
      if (!ends.length && !back.length) return bundles
      return after(
        standing([...ends, ...back]),
        (kept) =>
          after(die(ends.filter((e) => !kept.has(e)), st), (died) =>
            after(
              each(
                back.filter((e) => kept.has(e)),
                [] as Bundle[],
                (out, e) => after(revive(e, st, held), (b) => [...out, ...b]),
              ),
              (back) => settle([...bundles, ...died, ...back], st, held),
            )),
      )
    })
  }
  return { tx, settle }
}
