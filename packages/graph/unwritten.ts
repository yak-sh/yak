// What a batch asked for and admission dropped without a word: a value for a
// computed property. It is derived, so there is nothing to write, and the
// write goes on without it (./admit.ts). A caller who set `task.status` to
// `done` meant something by it, though, so the write's answer says what was
// dropped, and where a status ladder computes the property, the patch that
// gives the status asked for.

import type { Ladder, Vocab } from '@yaks/vocab'
import type { Bundle, Comp } from './bundle.ts'
import { comps, dead } from './bundle.ts'

// The patch that makes an entity read as `status`: the first rung giving it
// worn, and every rung that would outrank it gone. Nothing where no rung gives
// it, or where one of those components is not a client's to write.
let climb = (
  vocab: Vocab,
  { rungs, default: rest }: Ladder,
  status: unknown,
): Comp | undefined => {
  let at = rungs.findIndex((r) => r.status == status)
  if (at < 0 && status != rest) return undefined
  let over = at < 0 ? rungs : rungs.slice(0, at)
  let patch: Comp = {
    ...at < 0 ? {} : { [rungs[at].comp]: {} },
    ...Object.fromEntries(over.map((r) => [r.comp, null])),
  }
  return Object.keys(patch).every((c) => vocab.comp(c)?.wire)
    ? patch
    : undefined
}

// The status the batch itself gives an entity: its marks', or the default for
// one the batch creates under an alias. Unknown for any other.
let worn = (batch: Bundle[], eid: string, { rungs, default: rest }: Ladder) =>
  rungs.find((r) => batch.some((b) => b.entity.eid == eid && b[r.comp]))
    ?.status ?? (eid[0] == '$' ? rest : undefined)

/**
 * A line for each computed property a batch gives a value, saying nothing was
 * written to it and what to write instead. A status the batch itself
 * already gives needs no line.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { loadVocab } from '@yaks/vocab'
 * let vocab = loadVocab({
 *   $defs: {
 *     loan: {
 *       component: true,
 *       status: { lost: 'lost', returned: 'back', default: 'out' },
 *     },
 *     lost: { component: true },
 *     returned: { component: true },
 *   },
 * })
 * let loan = { entity: { eid: 'a' }, loan: { status: 'back' } }
 * equal(unwritten([loan], vocab), [
 *   'loan.status was not written: it is computed. ' +
 *   'To make it read "back", write {"returned":{},"lost":null}.',
 * ])
 * equal(unwritten([{ ...loan, returned: {} }], vocab), [])
 * let made = { entity: { eid: '$new' }, loan: { status: 'out' } }
 * equal(unwritten([made], vocab), [])
 * ```
 */
export let unwritten = (batch: Bundle[], vocab: Vocab): string[] => {
  let lines = batch.filter((b) => !dead(b)).flatMap((b) =>
    comps(b).flatMap(([name, patch]) =>
      Object.entries(patch ?? {}).flatMap(([key, value]) => {
        let prop = vocab.prop(name, key)
        if (!prop?.computed) return []
        let ladder = key == 'status' ? vocab.comp(name)?.ladder : undefined
        if (ladder && worn(batch, b.entity.eid, ladder) == value) return []
        let patch = ladder && climb(vocab, ladder, value)
        let instead = patch
          ? ` To make it read ${JSON.stringify(value)}, write ${
            JSON.stringify(patch)
          }.`
          : prop.description
          ? ` It is ${prop.description}.`
          : ''
        return [`${name}.${key} was not written: it is computed.${instead}`]
      })
    )
  )
  return [...new Set(lines)]
}
