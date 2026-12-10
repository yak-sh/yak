// What a delete takes with it. Each reference property declares in the
// vocabulary what should happen to it when the entity it points at is deleted,
// and this phase implements all four possibilities:
//
//   cascade  the referencing entity is deleted too — a review of a deleted
//            book has nothing left to be about
//   detach   the property is set to null and the referencing entity survives
//            — a book whose publisher is deleted is still a book
//   release  the referencing component row is deleted, its entity survives — a
//            bookmark whose whole reason to exist was to point at something
//   keep     the reference stays as history — the tombstone is the record
//
// The graph decides what is deleted; storage only removes what it is told to.
// That split is the point: a cascade rule is about meaning, it is written in
// the vocabulary, and every storage adapter gets it without reimplementing it
// in SQL. Every surviving entity's change is added back into the batch the
// caller gets, so a client cache that applies the return value keeps no stale
// rows.
//
// It reads references backwards — what points at the entities being deleted —
// and that is one question: everything deleted along with these, and every
// reference that has to be cleared (`Doom`, ./storage.ts). A storage adapter
// that can compile the whole closure asks it as one statement (@yaks/sql's
// `doomSql`); one that cannot is walked here instead, with one reverse read
// per level through `about()` (./gather.ts). Either way the question is asked
// after the patches are written, because what points at the entities being
// deleted is a question about the graph as this batch leaves it.

import type { Death, Vocab } from '@yaks/vocab'
import { after } from '@yaks/fp'
import type { Bundle, Comp, Eid } from './bundle.ts'
import { comps, dead, tombstoned } from './bundle.ts'
import type { Doom, Gone, Loose, ReadTx, Tx } from './storage.ts'
import type { State } from './state.ts'
import { about, gather, holding } from './gather.ts'
import { PROVENANCE } from './stamp.ts'

// The components holding a reference declared with one of these death
// behaviors — exactly what an `about` read has to look through, and nothing
// wider.
let bearing = (vocab: Vocab, words: Death[]): string[] => [
  ...new Set(words.flatMap((w) => vocab.deaths(w).map(([comp]) => comp))),
]

// The two behaviors that clear a reference without deleting the referencing
// entity, in the order their patches are built.
let SOFT: Death[] = ['release', 'detach']

// The value of one reference property on a bundle, or null.
let at = (b: Bundle, comp: string, prop: string): Eid | null => {
  let v = (b[comp] as Comp | undefined)?.[prop]
  return v == null ? null : String(v)
}

// Sort a reverse read's results in the order the entities were created, not the
// order the read happened to return them in — which is per property, so an
// entity referencing a deleted one through two properties would land wherever
// the first property put it. The single-statement version returns that order
// too, so a client applying the batch cannot tell which path produced it.
let born = (bundles: Bundle[]): Bundle[] =>
  [...bundles].sort((a, b) => (a.entity.num ?? 0) - (b.entity.num ?? 0))

// The transitive closure, walked: breadth-first, one reverse read per level,
// so a whole chain costs one read per level rather than one read per property
// per link.
let walk = (
  tx: Tx,
  vocab: Vocab,
  killed: Eid[],
  look: string[],
): Gone[] | Promise<Gone[]> => {
  let list: Gone[] = killed.map((eid) => ({ eid, depth: 0 }))
  let props = vocab.deaths('cascade')
  if (!props.length) return list
  let rung = (front: Eid[], depth: number): Gone[] | Promise<Gone[]> => {
    if (!front.length) return list
    return after(about(tx, vocab, front, look), (found) => {
      let next: Eid[] = []
      for (let b of born(found)) {
        let eid = b.entity.eid
        if (list.some((g) => g.eid == eid)) continue
        let dies = props.some(([comp, prop]) => {
          let to = at(b, comp, prop)
          return to != null && front.includes(to)
        })
        if (!dies) continue
        list.push({ eid, depth })
        next.push(eid)
      }
      return rung(next, depth + 1)
    })
  }
  return rung([...killed], 1)
}

/**
 * The transitive closure of `cascade` references over a set of entities being
 * deleted: everything that exists about one of them is deleted with it, and so
 * is anything that exists about that.
 *
 * This is the phase's own worklist, exported because a plugin sometimes has to
 * know which entities are about to be deleted before they are — an observer
 * that reads a doomed entity's components has one chance, before the rows go.
 * It always walks the references: a plugin calls it in the phases that read
 * from the gather, where storage's own single-statement answer would be about
 * rows this batch has not written yet.
 */
export let doomed = (
  tx: Tx,
  vocab: Vocab,
  killed: Eid[],
  // Which components the walk reads through. It only ever decides by the
  // cascade properties; a caller that will also need the detach/release
  // references of the same entities passes a wider set, so one read serves
  // both.
  look: string[] = bearing(vocab, ['cascade']),
): Eid[] | Promise<Eid[]> =>
  after(walk(tx, vocab, killed, look), (gone) => gone.map((g) => g.eid))

// The detach/release references into a set of deleted entities, read out of
// the bundles that point at them. Only surviving entities need their
// references cleared — a deleted entity's own tombstone covers the rest.
let letting = (
  vocab: Vocab,
  owners: Bundle[],
  gone: Eid[],
): Loose[] => {
  let props = SOFT.flatMap((w) => vocab.deaths(w))
  let out: Loose[] = []
  for (let b of owners) {
    let eid = b.entity.eid
    if (gone.includes(eid)) continue
    for (let [comp, prop] of props) {
      let to = at(b, comp, prop)
      if (to != null && gone.includes(to)) out.push({ eid, comp, prop })
    }
  }
  return out
}

// What is deleted, and which references are cleared: storage's own answer when
// it has one, and the walk when it does not. The walk does a gather of its own
// — this phase runs after `mutate`, so it must see this batch's own writes —
// and reads the cascade properties together with the detach/release ones, so
// one reverse read serves both.
/** The full set of writes a deletion causes. */
export let deathPlan = (
  tx: Tx,
  vocab: Vocab,
  killed: Eid[],
): Doom | Promise<Doom> => {
  let soft = bearing(vocab, SOFT)
  let look = [...new Set([...bearing(vocab, ['cascade']), ...soft])]
  let walked = (): Doom | Promise<Doom> =>
    after(gather(tx, vocab, [{ about: killed, comps: look }]), (snap) => {
      let held = holding(tx, vocab, snap)
      return after(walk(held, vocab, killed, look), (gone) => {
        let dead = gone.map((g) => g.eid)
        // The detach/release references into everything deleted, including
        // the entities the walk turned up — one read, and no read at all when
        // this batch's own deletes were all of it.
        return after(about(held, vocab, dead, soft), (owners) => ({
          gone,
          loose: letting(vocab, born(owners), dead),
        }))
      })
    })
  return tx.doom ? after(tx.doom(killed), (told) => told ?? walked()) : walked()
}

/**
 * The batch that carries out this vocabulary's death rules here for entities
 * that died in another store. Graphs that share eids (a yaks.app space's apps)
 * each apply a delete only to their own rows, so a store holding a reference
 * to an entity another store deleted is told of the death and applies this:
 * each entity a `cascade` reference names one of `died` through is deleted, a
 * `release` reference's component is removed, and a `detach` reference's
 * property is cleared. Applied as an ordinary batch, so what it deletes
 * cascades on here as any delete does. An entity still standing here, a
 * component of it held in this store, has not died, and what refers to it
 * stays.
 */
export let bereft = (
  tx: ReadTx,
  vocab: Vocab,
  died: Eid[],
): Bundle[] | Promise<Bundle[]> => {
  let look = bearing(vocab, ['cascade', ...SOFT])
  if (!died.length || !look.length) return []
  return after(tx.get(died), (found) => {
    // An identity a reference here named holds nothing of the entity: a part
    // is a component.
    let standing = new Set(
      found.filter((b) => !dead(b) && comps(b).length).map((b) => b.entity.eid),
    )
    let gone = died.filter((eid) => !standing.has(eid))
    if (!gone.length) return []
    return after(about(tx, vocab, gone, look), (owners) => {
      let out: Bundle[] = []
      let points = ([comp, prop]: [string, string], b: Bundle) => {
        let to = at(b, comp, prop)
        return to != null && gone.includes(to)
      }
      for (let b of born(owners)) {
        if (dead(b)) continue
        if (vocab.deaths('cascade').some((p) => points(p, b))) {
          out.push(tombstoned({ eid: b.entity.eid }))
          continue
        }
        let patch: Bundle = { entity: { eid: b.entity.eid } }
        for (let p of vocab.deaths('release')) {
          if (points(p, b)) patch[p[0]] = null
        }
        for (let p of vocab.deaths('detach')) {
          let [comp, prop] = p
          if (patch[comp] === null || !points(p, b)) continue
          patch[comp] = { ...(patch[comp] as Comp | undefined), [prop]: null }
        }
        if (comps(patch).length) out.push(patch)
      }
      return out
    })
  })
}

// Clearing a reference: `detach` sets the property to null, `release` removes
// the whole component row. One patch per row that has to be cleared, in the
// vocabulary's property order — the same order however the answer was
// obtained.
let loosen = (
  tx: Tx,
  vocab: Vocab,
  loose: Loose[],
  word: 'detach' | 'release',
): Bundle[] | Promise<Bundle[]> => {
  let out: Bundle[] = []
  for (let [comp, prop] of vocab.deaths(word)) {
    for (let l of loose) {
      if (l.comp != comp || l.prop != prop) continue
      out.push({
        entity: { eid: l.eid },
        [comp]: word == 'detach' ? { [prop]: null } : null,
      })
    }
  }
  return out.length ? after(tx.patch(out), () => out) : out
}

// What a vocabulary keeps about an entity rather than in it, worked out once
// per vocabulary: the provenance it declares, and every component it declares
// not `substantive`.
let keptBy = new WeakMap<Vocab, Set<string>>()
let keptAbout = (vocab: Vocab): Set<string> => {
  let kept = keptBy.get(vocab)
  if (!kept) {
    kept = new Set(
      vocab.all.filter((c) =>
        PROVENANCE.includes(c) || vocab.comp(c)?.substantive === false
      ),
    )
    keptBy.set(vocab, kept)
  }
  return kept
}

/**
 * The cascade phase: work out everything that is deleted along with what this
 * batch deleted, clear the detach and release references, remove those
 * entities, and add a bundle for each of them to the batch. A caller that
 * applies the returned batch to a cache ends up exactly where the graph is.
 */
export let cascade = (
  bundles: Bundle[],
  tx: Tx,
  vocab: Vocab,
  st: State,
): Bundle[] | Promise<Bundle[]> => {
  // Provenance records writes, not a reason for an entity to exist: its stamps
  // and the writers of its values (@yaks/provenance). Neither is a component
  // its vocabulary declares not `substantive`: what a plugin keeps about an
  // entity, such as who may read it. Marks such as completed/archived do
  // record an act and remain substantive.
  let kept = keptAbout(vocab)
  let provenance = (c: string) => kept.has(c)
  let empty = (changed: Bundle[]): Eid[] | Promise<Eid[]> => {
    if (!kept.size) return []
    let eids = [
      ...new Set(
        changed.filter((b) =>
          !dead(b) && (
            !comps(b).length ||
            comps(b).some(([c, v]) => v == null || provenance(c))
          )
        )
          .map((b) => b.entity.eid),
      ),
    ]
    if (!eids.length) return []
    return after(
      tx.get(eids),
      (rows) =>
        rows.filter((b) =>
          !dead(b) &&
          comps(b).some(([c, v]) => v != null && provenance(c)) &&
          !comps(b).some(([c, v]) => v != null && !provenance(c))
        ).map((b) => b.entity.eid),
    )
  }
  let emptied = (out: Bundle[], eids: Eid[]): Bundle[] => {
    for (let eid of eids) {
      if (st.killed.includes(eid)) continue
      st.killed.push(eid)
      out.push(tombstoned({ eid }))
    }
    return out
  }
  let swept = new Set<Eid>()
  let pass = (out: Bundle[]): Bundle[] | Promise<Bundle[]> => {
    let pending = st.killed.filter((eid) => !swept.has(eid))
    if (!pending.length) return out
    return after(deathPlan(tx, vocab, pending), ({ gone, loose }) => {
      let killed = [...new Set([...pending, ...gone.map((g) => g.eid)])]
      emptied(out, killed)
      for (let eid of killed) swept.add(eid)
      return after(
        loosen(tx, vocab, loose, 'release'),
        (released) =>
          after(
            loosen(tx, vocab, loose, 'detach'),
            (detached) =>
              after(tx.remove(killed.map((eid) => ({ eid }))), () => {
                let changed = [...released, ...detached]
                out.push(...changed)
                // A released component may have been its owner's last. Its
                // death has the same reference consequences as an explicit one,
                // so continue to a fixed point within this transaction.
                return after(empty(changed), (eids) => pass(emptied(out, eids)))
              }),
          ),
      )
    })
  }
  return after(empty(bundles), (eids) => pass(emptied([...bundles], eids)))
}
