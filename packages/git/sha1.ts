// SHA-1 with its state kept between chunks — the one digest in this package
// that is not `crypto.subtle`'s.
//
// A packfile ends in the SHA-1 of every byte before it, and a packfile is a
// stream: objects arrive one at a time and leave as soon as they are deflated.
// `crypto.subtle.digest` wants the whole message in one buffer, so computing
// the trailer with it would mean holding the finished packfile in memory to
// write twenty bytes at the end — a clone's worth of bytes, for a trailer.
// Here the digest is fed as the stream goes past, so a packfile of any size
// costs one 64-byte block.
//
// Every byte of a pack passes through it, so it is the runtime's own hash
// wherever the runtime has one: `node:crypto`, which Deno, Node and workerd
// (`nodejs_compat`) all supply, reached at run time so a browser bundle needs
// none. In workerd it is about ten times as fast as script and makes no
// garbage. A browser falls back to `portableSha1`.
//
// SHA-1 is a name here and never a security claim, the same as the object ids
// in ./oid.ts: it is what the packfile format specifies, so it is what we
// write.

/** A digest in progress: bytes in, the twenty bytes that name them out. */
export type Sha1 = {
  /** fold another run of bytes in */
  update: (bytes: Uint8Array) => void
  /** pad, finish, and return the twenty bytes — once */
  digest: () => Uint8Array<ArrayBuffer>
}

type Hash = { update: (bytes: Uint8Array) => unknown; digest: () => Uint8Array }
type Builtins = { getBuiltinModule?: (id: string) => unknown }

// The runtime's streaming SHA-1, where it has `node:crypto`.
let hashing = (() => {
  let process = (globalThis as { process?: Builtins }).process
  let crypto = process?.getBuiltinModule?.('node:crypto') as
    | { createHash?: (algorithm: string) => Hash }
    | undefined
  let create = crypto?.createHash
  return create && (() => create('sha1'))
})()

let native = (start: () => Hash): Sha1 => {
  let hash = start()
  return {
    update: (bytes) => void hash.update(bytes),
    digest: () => new Uint8Array(hash.digest()),
  }
}

/** Start a SHA-1: the runtime's own where it has one, else
 * {@link portableSha1}. */
export let sha1 = (): Sha1 => hashing ? native(hashing) : portableSha1()

let rotl = (x: number, n: number): number => (x << n) | (x >>> (32 - n))

/** Start a SHA-1 in script, for a runtime without `node:crypto`. The
 * algorithm is FIPS 180-4 section 6.1.2 verbatim, in 32-bit integer
 * arithmetic: the `| 0` after every addition is what keeps a JavaScript number
 * a machine word. */
export let portableSha1 = (): Sha1 => {
  let h = new Int32Array([
    0x67452301,
    0xefcdab89,
    0x98badcfe,
    0x10325476,
    0xc3d2e1f0,
  ])
  let block = new Uint8Array(64)
  let view = new DataView(block.buffer)
  let w = new Int32Array(80)
  let at = 0 // bytes waiting in the block
  let len = 0 // bytes seen, all told

  // One 64-byte block: the message schedule, then eighty rounds of it.
  let round = () => {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(i * 4)
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1)
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4]
    for (let i = 0; i < 80; i++) {
      let f = i < 20
        ? (b & c) | (~b & d)
        : i < 40
        ? b ^ c ^ d
        : i < 60
        ? (b & c) | (b & d) | (c & d)
        : b ^ c ^ d
      let k = i < 20
        ? 0x5a827999
        : i < 40
        ? 0x6ed9eba1
        : i < 60
        ? 0x8f1bbcdc
        : 0xca62c1d6
      let t = (rotl(a, 5) + f + e + k + w[i]) | 0
      e = d
      d = c
      c = rotl(b, 30)
      b = a
      a = t
    }
    h[0] += a
    h[1] += b
    h[2] += c
    h[3] += d
    h[4] += e
  }

  let update = (bytes: Uint8Array) => {
    len += bytes.length
    for (let i = 0; i < bytes.length;) {
      let n = Math.min(64 - at, bytes.length - i)
      block.set(bytes.subarray(i, i + n), at)
      at += n
      i += n
      if (at == 64) {
        round()
        at = 0
      }
    }
  }

  let one = new Uint8Array(1)
  let pad = new Uint8Array(64)

  let digest = (): Uint8Array<ArrayBuffer> => {
    // This is the message's own length, so it is read before the padding adds
    // to it.
    let bits = len * 8
    one[0] = 0x80
    update(one)
    update(pad.subarray(0, (56 - at + 64) % 64))
    view.setUint32(56, Math.floor(bits / 0x100000000))
    view.setUint32(60, bits >>> 0)
    round()
    at = 0
    let out = new Uint8Array(20)
    let name = new DataView(out.buffer)
    h.forEach((x, i) => name.setUint32(i * 4, x >>> 0))
    return out
  }

  return { update, digest }
}
