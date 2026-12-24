/** What was worked out about each text, bounded by how many characters are held
 * rather than by how many texts. Statements run from a hundred characters to
 * tens of thousands, and the long ones cost the most to work out again, so a
 * cap on one text's length would forget exactly those. */
export type Held<V> = {
  get: (key: string) => V | undefined
  set: (key: string, value: V) => void
}

/**
 * Hold up to `limit` characters, letting go of what was asked for longest ago.
 * `more` counts the characters a value holds beside its key.
 *
 * ```ts
 * import { held } from './held.ts'
 * import { equal } from '@yaks/testing'
 *
 * let lengths = held<number>(6)
 * lengths.set('abc', 3)
 * lengths.set('de', 2)
 * lengths.get('abc')
 * lengths.set('fg', 2)
 * equal(['abc', 'de', 'fg'].map(lengths.get), [3, undefined, 2])
 * ```
 */
export let held = <V>(
  limit: number,
  more: (value: V) => number = () => 0,
): Held<V> => {
  let kept = new Map<string, V>(), total = 0
  let size = (key: string, value: V) => key.length + more(value)
  let drop = (key: string) => {
    let value = kept.get(key)
    if (value === undefined) return
    total -= size(key, value)
    kept.delete(key)
  }
  return {
    get: (key) => {
      let value = kept.get(key)
      if (value === undefined) return
      kept.delete(key)
      kept.set(key, value)
      return value
    },
    set: (key, value) => {
      drop(key)
      let own = size(key, value)
      if (own > limit) return
      while (total + own > limit) drop(kept.keys().next().value!)
      kept.set(key, value)
      total += own
    },
  }
}
