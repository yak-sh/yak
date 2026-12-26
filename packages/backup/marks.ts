// Which of a bucket's objects were seen, in 8 bytes each rather than a key and
// an etag: half a million of them fit in a Worker beside the copying.

/// mark('a') == mark('a') -> true
/// mark('a') == mark('b') -> false
export let mark = (text: string): bigint => {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909)
  let found = BigInt(a >>> 0) << 32n | BigInt(b >>> 0)
  return found > GONE ? found : found + 2n
}

let EMPTY = 0n, GONE = 1n

export type Marks = {
  add(text: string): void
  /** `add` for a mark already computed, as a checkpoint replays it. */
  addMark(value: bigint): void
  has(text: string): boolean
  delete(text: string): void
  /** `delete` for a mark already computed. */
  deleteMark(value: bigint): void
  /** Each mark held, in no order. */
  all(): Iterable<bigint>
  holds(mark: bigint): boolean
}

/** A set of marks, in one array probed from each mark's own place. */
export let marks = (): Marks => {
  let slots = new BigUint64Array(1024), used = 0
  let at = (value: bigint) => {
    let i = Number(value & BigInt(slots.length - 1))
    while (slots[i] != EMPTY && slots[i] != value) {
      i = (i + 1) % slots.length
    }
    return i
  }
  let put = (value: bigint) => {
    let i = at(value)
    if (slots[i] == value) return
    slots[i] = value
    used++
  }
  let grow = () => {
    let old = slots
    slots = new BigUint64Array(old.length * 2)
    used = 0
    for (let value of old) if (value > GONE) put(value)
  }
  let holds = (value: bigint) => slots[at(value)] == value
  let addMark = (value: bigint) => {
    if (used * 3 > slots.length * 2) grow()
    put(value)
  }
  let deleteMark = (value: bigint) => {
    let i = at(value)
    if (slots[i] != EMPTY) slots[i] = GONE
  }
  return {
    add: (text) => addMark(mark(text)),
    addMark,
    has: (text) => holds(mark(text)),
    delete: (text) => deleteMark(mark(text)),
    deleteMark,
    all: function* () {
      for (let value of slots) if (value > GONE) yield value
    },
    holds,
  }
}
