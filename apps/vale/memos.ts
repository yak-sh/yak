// What the generator works out once and reads again: roads, village streets and
// what stands beside them, what each level builds, models' face planes, walking
// routes, and what each level grows and houses.
// In memory unless `useMemos` says: the page's are rows of its own graph
// (kept.ts), and a world worker borrows those it needs (grow.ts).
import type { Profile, Vec } from '@yaks/voxel/mesh'
import type { Node } from './gather.ts'
import type { Wildlife } from './homes.ts'
import type { Street } from './streets.ts'
import type { Prop } from './terrain.ts'
import type { Road } from './ways.ts'

/** Values kept by key, the oldest let go first. */
export type Memo<T> = {
  get: (key: string) => T | undefined
  /** Keep a value and answer it as `get` now will. */
  put: (key: string, value: T) => T
  /** Keep many at once. */
  fill: (values: [key: string, value: T][]) => void
  /** Forget every value `take` picks, or all of them. */
  drop: (take?: (key: string) => boolean) => void
}

/** Every memo, by the component its rows wear in the page's graph. */
export type Memos = {
  road: Memo<Road>
  street: Memo<Street>
  structures: Memo<Prop[]>
  furnishings: Memo<Prop[]>
  profile: Memo<Profile>
  route: Memo<Vec[]>
  forage: Memo<Node[]>
  wildlife: Memo<Wildlife>
}

/** How many of each are kept. */
export let MOST: Record<keyof Memos, number> = {
  road: 256,
  street: 64,
  structures: 128,
  furnishings: 64,
  profile: 2000,
  route: 2000,
  forage: 64,
  wildlife: 64,
}

/** A memo in this thread's memory, holding the last `most` values put.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let m = memo<number>(1)
 * m.put('a', 1)
 * m.put('b', 2)
 * assertEquals([m.get('a'), m.get('b')], [undefined, 2])
 * ```
 */
export let memo = <T>(most: number): Memo<T> => {
  let got = new Map<string, T>()
  let put = (key: string, value: T) => {
    got.delete(key)
    got.set(key, value)
    if (got.size > most) got.delete(got.keys().next().value!)
    return value
  }
  return {
    get: (key) => got.get(key),
    put,
    fill: (values) => values.forEach(([key, value]) => put(key, value)),
    drop: (take) => {
      if (!take) return got.clear()
      for (let key of got.keys()) if (take(key)) got.delete(key)
    },
  }
}

export let inMemory = (): Memos => ({
  road: memo(MOST.road),
  street: memo(MOST.street),
  structures: memo(MOST.structures),
  furnishings: memo(MOST.furnishings),
  profile: memo(MOST.profile),
  route: memo(MOST.route),
  forage: memo(MOST.forage),
  wildlife: memo(MOST.wildlife),
})

/** Where this thread keeps them now. */
export let memos = inMemory()

/** Keep them here from now on. */
export let useMemos = (next: Memos): void => {
  memos = next
}

/** One vale's part of a memo: its keys begin with `prefix`. */
export let under = <W extends keyof Memos>(
  word: W,
  prefix: string,
): Memos[W] => {
  let all = () => memos[word] as Memo<unknown>
  return {
    get: (key: string) => all().get(prefix + key),
    put: (key: string, value: unknown) => all().put(prefix + key, value),
    fill: (values: [string, unknown][]) =>
      all().fill(values.map(([key, value]) => [prefix + key, value])),
    drop: (take?: (key: string) => boolean) =>
      all().drop((key) =>
        key.startsWith(prefix) && (!take || take(key.slice(prefix.length)))
      ),
  } as Memos[W]
}
