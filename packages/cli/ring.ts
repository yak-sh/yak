// A bounded history one thread writes and another reads through shared memory.
// The reader needs no message from the writer, so what was written while the
// reader's thread was held is there the moment it resumes.

let HEAD = 8, SLOT = 8

/** A history of `T`, each kept as JSON. One thread adds; any thread holding
 * `buffer` reads. */
export type Ring<T> = {
  buffer: SharedArrayBuffer
  /** keep `value`; false, and nothing kept, when it is too long for a slot */
  add: (value: T) => boolean
  /** what is kept, oldest first */
  read: () => T[]
}

/// [1, 2, 3].reduce((r, n) => (r.add(n), r), ring<number>(2, 16)).read() -> [2, 3]
/// ring<string>(2, 16).add('longer than its slot') -> false
/** The newest `slots` values of up to `bytes` of JSON each (a multiple of 4).
 * A slot publishes its sequence after its bytes, so a reader discards one
 * overwritten during its copy. */
export let ring = <T>(
  slots: number,
  bytes: number,
  buffer: SharedArrayBuffer = new SharedArrayBuffer(
    HEAD + slots * (SLOT + bytes),
  ),
): Ring<T> => {
  let words = new Int32Array(buffer)
  let encode = new TextEncoder(), decode = new TextDecoder()
  let place = (seq: number) => HEAD + (seq % slots) * (SLOT + bytes)
  return {
    buffer,
    add: (value) => {
      let text = encode.encode(JSON.stringify(value))
      if (text.length > bytes) return false
      let seq = Atomics.load(words, 0) + 1, pos = place(seq)
      Atomics.store(words, pos / 4, -seq)
      words[pos / 4 + 1] = text.length
      new Uint8Array(buffer, pos + SLOT, text.length).set(text)
      Atomics.store(words, pos / 4, seq)
      Atomics.store(words, 0, seq)
      return true
    },
    read: () => {
      let end = Atomics.load(words, 0), kept: T[] = []
      for (let seq = Math.max(1, end - slots + 1); seq <= end; seq++) {
        let pos = place(seq)
        if (Atomics.load(words, pos / 4) != seq) continue
        let size = words[pos / 4 + 1]
        if (size < 0 || size > bytes) continue
        let text = new Uint8Array(buffer, pos + SLOT, size).slice()
        if (Atomics.load(words, pos / 4) != seq) continue
        kept.push(JSON.parse(decode.decode(text)))
      }
      return kept
    },
  }
}
