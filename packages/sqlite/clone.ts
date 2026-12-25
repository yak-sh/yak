// Copies of what memory holds, for plain JSON cheaper than structuredClone,
// whose call alone costs more than a small answer's copy.

/** What `cloned` answers for a value it leaves to structuredClone. */
export const OTHER = Symbol('other')

/** A JSON value copied: primitives, plain objects and arrays, each object met
 * once. Anything else (a Date, bytes, a Map, a hole, an object met twice) is
 * OTHER, since structuredClone copies those as a read of them expects. */
export let cloned = (value: unknown, seen: Set<object>): unknown => {
  if (typeof value != 'object' || value === null) {
    return typeof value == 'function' || typeof value == 'symbol'
      ? OTHER
      : value
  }
  if (seen.has(value)) return OTHER
  seen.add(value)
  let proto = Object.getPrototypeOf(value)
  if (proto == Array.prototype) {
    let from = value as unknown[], out = new Array(from.length)
    for (let i = 0; i < from.length; i++) {
      let v = i in from ? cloned(from[i], seen) : OTHER
      if (v === OTHER) return OTHER
      out[i] = v
    }
    return out
  }
  if (proto != Object.prototype && proto != null) return OTHER
  let out: Record<string, unknown> = {}
  for (let key of Object.keys(value)) {
    let v = cloned((value as Record<string, unknown>)[key], seen)
    if (v === OTHER) return OTHER
    out[key] = v
  }
  return out
}

/** A copy of a value that is JSON and shares no object. */
export let dup = (value: unknown): unknown => {
  if (typeof value != 'object' || value === null) return value
  if (Array.isArray(value)) return value.map(dup)
  let out: Record<string, unknown> = {}
  for (let key in value) out[key] = dup((value as Record<string, unknown>)[key])
  return out
}
