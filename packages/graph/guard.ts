// The precondition: a write that states the value it was based on. `$was`
// carries, per property, the SHA-256 of the value the caller read (or `null`
// for "I read no value"); if the stored value has changed since, the whole
// batch is refused and the committed value is reported back, so the caller can
// merge onto it rather than overwriting a writer it never saw. It works like
// git's `--ff-only`.
//
// Two details matter, and both are the difference between a check that works
// and one that only looks like it does. The batch is refused as a whole: a
// batch guarding two properties that loses one of them must apply neither, or
// you end up with a title from one writer and a body from another. And every
// property named must be declared — a check on a property that does not exist
// would read `undefined`, compare equal to "absent", and protect nothing,
// which is the failure mode with a safety label on it.
//
// An entity deleted since it was read is not stale but gone. Its `$was` is
// still checked for names, then left to the mutate phase, which swallows a
// write that raced a delete (./mutate.ts) rather than refusing the batch
// around it. An id that names nothing at all held no value to read, so a
// `$was` stating one is refused as naming nothing, not as a value that moved.

import type { Vocab } from '@yaks/vocab'
import { after } from '@yaks/fp'
import type { Bundle, Comp } from './bundle.ts'
import { dead, TOMBSTONE } from './bundle.ts'
import type { Access, WriteOpts } from './graph.ts'
import type { Tx } from './storage.ts'
import { token } from './sha256.ts'
import { labelQueries } from './query-values.ts'
import { namesBetween } from './namespace.ts'
export { token } from './sha256.ts'
import { Refused, Stale } from './errors.ts'
export { Stale } from './errors.ts'

/** Apply a batch, answering false only if a `$was` precondition has moved.
 * All other errors propagate as they do from `apply`. */
export let guarded = async (
  g: Pick<Access, 'apply'>,
  bundles: Bundle[],
  opts?: WriteOpts,
): Promise<boolean> => {
  try {
    await g.apply(bundles, opts)
    return true
  } catch (error) {
    if (error instanceof Stale) return false
    throw error
  }
}

/**
 * The precondition phase: check every `$was` the batch carries against the
 * state as the batch found it, and throw {@link Stale} on the first property
 * that changed. It reads through the transaction, before anything in the
 * batch has been written — a check made after the batch's own writes would
 * refuse a value the batch itself had just written.
 */
export let guard = (
  bundles: Bundle[],
  tx: Tx,
  vocab: Vocab,
  reader = vocab,
): Bundle[] | Promise<Bundle[]> => {
  let guarded = bundles.filter((b) => b.$was)
  if (!guarded.length) return bundles
  return after(tx.get(guarded.map((b) => b.entity.eid)), (found) => {
    preconditions(guarded, found, vocab, reader)
    return bundles
  })
}

/** Check each bundle's `$was` against `found`, the entities as they stand,
 * read by the caller: throws {@link Stale} on the first property that
 * changed, as {@link guard} does. */
export let preconditions = (
  bundles: Bundle[],
  found: Bundle[],
  vocab: Vocab,
  reader = vocab,
): void => {
  let current = labelQueries(vocab, reader)(found)
  let at = new Map(current.map((b) => [b.entity.eid, b]))
  let physical = current === found
    ? at
    : new Map(found.map((b) => [b.entity.eid, b]))
  for (let b of bundles) {
    let stored = at.get(b.entity.eid)
    let buried = !!stored && dead(stored)
    for (let [comp, props] of Object.entries(b.$was ?? {})) {
      if (comp != 'entity' && comp != TOMBSTONE && !vocab.comp(comp)) {
        throw new Refused(`unknown component in $was: ${comp}`)
      }
      for (let [prop, want] of Object.entries(props)) {
        let identity = comp == 'entity' && prop == 'eid'
        if (!identity && prop !== '' && !vocab.prop(comp, prop)) {
          throw new Refused(`unknown property in $was: ${comp}.${prop}`)
        }
        let expected = want ?? null
        // First creation requires an unused identity, including no grave.
        // Other guards keep the existing delete-race semantics below.
        if (buried && identity && expected === null && b.$restore) continue
        if (buried && comp != TOMBSTONE && !(identity && expected === null)) {
          continue
        }
        let cur = prop === ''
          ? stored?.[comp] ?? null
          : (stored?.[comp] as Comp | undefined)?.[prop] ?? null
        let raw = physical.get(b.entity.eid)?.[comp]
        if (
          token(cur) === expected ||
          current !== found &&
            token(prop === '' ? raw : (raw as Comp | undefined)?.[prop]) ===
              expected
        ) continue
        // A value read from an id that names nothing was never read: the
        // id is mistyped or made up, which no re-read would merge onto.
        if (!stored) {
          throw new Refused(
            `${b.entity.eid} names nothing: $was says its ${comp}.${prop} ` +
              `was read, and no entity has that id or name`,
            { eid: b.$alias ?? b.entity.eid, comp, prop },
          )
        }
        let names = namesBetween(vocab, reader)
        throw new Stale(
          b.entity.eid,
          names.comp(comp),
          names.prop(comp, prop),
          cur,
        )
      }
    }
  }
}
