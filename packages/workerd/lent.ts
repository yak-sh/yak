// Random values for a module that asks while it loads. A Worker refuses
// randomness outside a request, and a module opened by `import()` loads
// outside the request that opened it, so one such line fails every request
// that needs the module. The bundler (workers/yak/bundle.ts `regroup`) has
// each `import()` call `lend` first, inside the request, and what the module
// asks for comes from the bytes drawn then.

type Random = Pick<Crypto, 'getRandomValues' | 'randomUUID'>

let SIZE = 4096

let outside = (error: unknown) =>
  error instanceof Error && /global scope/i.test(error.message)

let hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** Has `crypto` answer from bytes drawn earlier wherever the runtime refuses
 * it for running outside a request. The function returned draws them, and does
 * nothing while none are used. Each byte is given once; with too few left, the
 * runtime's own refusal is thrown. */
export let lending = (crypto: Random): () => void => {
  let fill = crypto.getRandomValues.bind(crypto)
  let uuid = crypto.randomUUID.bind(crypto)
  let drawn = new Uint8Array(SIZE)
  let left = 0
  let take = (into: Uint8Array, refused: unknown) => {
    if (!outside(refused) || into.length > left) throw refused
    left -= into.length
    into.set(drawn.subarray(left, left + into.length))
    drawn.fill(0, left, left + into.length)
  }
  crypto.getRandomValues = ((into: ArrayBufferView<ArrayBuffer>) => {
    try {
      return fill(into)
    } catch (refused) {
      take(
        new Uint8Array(into.buffer, into.byteOffset, into.byteLength),
        refused,
      )
      return into
    }
  }) as Crypto['getRandomValues']
  crypto.randomUUID = () => {
    try {
      return uuid()
    } catch (refused) {
      let bytes = new Uint8Array(16)
      take(bytes, refused)
      bytes[6] = bytes[6] & 0x0f | 0x40
      bytes[8] = bytes[8] & 0x3f | 0x80
      let h = hex(bytes)
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${
        h.slice(16, 20)
      }-${h.slice(20)}`
    }
  }
  return () => {
    if (left == SIZE) return
    try {
      fill(drawn)
      left = SIZE
    } catch (error) {
      // An `import()` made while a module loads: what is left still serves.
      if (!outside(error)) throw error
    }
  }
}
