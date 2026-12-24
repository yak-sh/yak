// One copy of data that many watches hold alike.
import { same } from '@yaks/fp'

// The pool looks for entries nobody holds once it has grown this large, and
// again each time it doubles past what that left.
let ROOM = 1024

/// let row = pool()
/// let a = row('b1', { price: 3 })
/// row('b1', { price: 3 }) === a -> true
/// row('b1', { price: 4 }) === a -> false
/**
 * Answers the value already held under a key when it holds the same data as
 * the one given, else the one given. Players standing in one place each watch
 * a window of their own over it, and a page's every watch notes what its rows
 * carry: read apart, equal rows are a copy apiece, 3.8 MB a player on
 * Mossvale's store (T-9210). The pool holds its values weakly, so it keeps
 * nothing a watch has let go of. A pooled value is shared, so nobody changes
 * one. `alike` compares what plain data can't say.
 */
export let pool = <T extends object>(
  alike: (a: T, b: T) => boolean = same,
): (key: string, value: T) => T => {
  let held = new Map<string, WeakRef<T>>(), room = ROOM
  let sweep = () => {
    for (let [key, ref] of held) if (!ref.deref()) held.delete(key)
    room = Math.max(ROOM, held.size * 2)
  }
  return (key, value) => {
    let was = held.get(key)?.deref()
    if (was && alike(was, value)) return was
    if (held.size >= room) sweep()
    held.set(key, new WeakRef(value))
    return value
  }
}
