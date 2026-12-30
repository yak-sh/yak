// What this process holds in memory, counted by whoever holds it and read by
// whoever must say so, such as the report of a kill for memory: a runtime that
// tells a program no figure for its heap leaves counting as the only answer.

/** Counts by name, such as `{ rows: 40 }`. */
export type Counts = Record<string, number>

type Entry = {
  name: string
  owner: WeakRef<object>
  count: () => Counts | undefined
}
let entries = new Set<Entry>()

// Entries whose owner is gone are looked for once this many stand, and again
// each time they double past what that left.
let ROOM = 1024
let room = ROOM
let sweep = () => {
  for (let e of entries) if (!e.owner.deref()) entries.delete(e)
  room = Math.max(ROOM, entries.size * 2)
}

/**
 * Has {@link census} count `held` under `name` for as long as `owner` lives,
 * and answers `owner`. The owner is held weakly, and `held` only while the
 * owner lives. `count` is held for as long, so write it at a module's top
 * level: a closure over the owner would keep the owner alive.
 */
export let counted = <O extends object, H>(
  name: string,
  owner: O,
  held: H,
  count: (held: H) => Counts,
): O => {
  // A Worker pinned to an old compatibility date has no WeakRef: it counts
  // nothing, rather than fail as a module that counts loads.
  if (typeof WeakRef == 'undefined') return owner
  // Keyed by the owner, so what is held may itself reach the owner.
  let by = new WeakMap<object, H>([[owner, held]])
  let ref = new WeakRef<object>(owner)
  if (entries.size >= room) sweep()
  entries.add({
    name,
    owner: ref,
    count: () => {
      let o = ref.deref()
      return o && by.has(o) ? count(by.get(o)!) : undefined
    },
  })
  return owner
}

/**
 * What stands now, by name: how many are counted under it (`of`), and the sum
 * of each of their counts.
 *
 * ```ts
 * import { census, counted } from '@yaks/fp/census'
 * import { equal } from '@yaks/testing'
 * let size = (m: Map<string, number>) => ({ rows: m.size })
 * let a = new Map([['x', 1]]), b = new Map([['y', 1], ['z', 2]])
 * counted('example', a, a, size)
 * counted('example', b, b, size)
 * equal(census().example, { of: 2, rows: 3 })
 * equal([a.size, b.size], [1, 2])
 * ```
 */
export let census = (): Record<string, Counts> => {
  let out: Record<string, Counts> = {}
  for (let e of entries) {
    let counts = e.count()
    if (!counts) {
      entries.delete(e)
      continue
    }
    let sum = out[e.name] ??= { of: 0 }
    sum.of++
    for (let [k, n] of Object.entries(counts)) sum[k] = (sum[k] ?? 0) + n
  }
  return out
}
