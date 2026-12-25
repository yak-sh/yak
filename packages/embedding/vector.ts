// The vectors themselves: how one is stored, read back, and compared.
//
// A vector is a `Float32Array`. The store holds it as a blob: its raw floats
// ({@link pack}), or its int8 codes and a short tail ({@link packCodes}), a
// quarter of the bytes. The blob's length says which, and the dimension with
// it, so no column has to carry either, and a vector from a different model,
// with a different dimension, is refused by arithmetic rather than by
// bookkeeping. {@link vectorIn} reads both.
//
// Comparison is cosine similarity: 1 identical, 0 unrelated, negative opposed.
// For unit-length vectors that is just the dot product, and everything stored
// here is normalized on the way in, so ranking a corpus is one multiply-add
// pass per vector.

/** A vector's raw bytes, for storing it as a blob. */
export let pack = (v: Float32Array): Uint8Array =>
  new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))

/**
 * A vector read back from its blob. The copy is deliberate: a `Float32Array`
 * needs a 4-byte-aligned buffer, and bytes handed back by a driver are aligned
 * only by luck.
 */
export let unpack = (bytes: Uint8Array): Float32Array =>
  new Float32Array(bytes.slice().buffer)

/**
 * A vector read back from its blob without a copy where it can be: a view of
 * the bytes where they are 4-byte aligned, {@link unpack}'s copy where not.
 * The view shares the bytes, so it is for reading.
 */
export let floats = (bytes: Uint8Array): Float32Array =>
  bytes.byteOffset % 4 == 0
    ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
    : unpack(bytes)

/**
 * The same direction at length 1. A zero vector has no direction, so it comes
 * back unchanged — {@link cosine} answers 0 against it, which is what "unrelated
 * to everything" should read as.
 */
export let unit = (v: Float32Array): Float32Array => {
  let sum = 0
  for (let x of v) sum += x * x
  let len = Math.sqrt(sum)
  if (!len) return v
  let out = new Float32Array(v.length)
  for (let i = 0; i < v.length; i++) out[i] = v[i] / len
  return out
}

/**
 * Cosine similarity, 1 for the same direction and 0 for unrelated. Two vectors
 * of different lengths are from different spaces and score 0 — a model change
 * makes every old vector unrelated rather than subtly wrong.
 */
export let cosine = (a: Float32Array, b: Float32Array | Int8Array): number => {
  if (a.length != b.length) return 0
  let dot = 0, la = 0, lb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    la += a[i] * a[i]
    lb += b[i] * b[i]
  }
  let len = Math.sqrt(la) * Math.sqrt(lb)
  return len ? dot / len : 0
}

/**
 * Code `v` into `codes` from `at`: each coordinate over the largest, rounded
 * to one of 255 steps from -127 to 127. Returns the scale that turns the
 * codes' dot product with a query back into cosine times the query's length;
 * 0 for a vector with no direction. The codes alone keep the direction, so
 * their cosine is the vector's, give or take a step.
 */
export let code = (
  v: Float32Array | Int8Array,
  codes: Int8Array,
  at = 0,
): number => {
  let max = 0, sum = 0, dim = v.length
  for (let j = 0; j < dim; j++) {
    let x = v[j]
    sum += x * x
    if (x > max) max = x
    else if (-x > max) max = -x
  }
  if (!max) {
    codes.fill(0, at, at + dim)
    return 0
  }
  let k = 127 / max
  for (let j = 0; j < dim; j++) codes[at + j] = Math.round(v[j] * k)
  return max / 127 / Math.sqrt(sum)
}

/** A vector's int8 codes as a blob, the shape a native int8 scan reads. */
export let coded = (v: Float32Array | Int8Array): Uint8Array => {
  let codes = new Int8Array(v.length)
  code(v, codes)
  return new Uint8Array(codes.buffer)
}

/**
 * A vector's int8 codes as its own row keeps them: the codes, then a tail of
 * one to four bytes, each the tail's length, that makes the whole one byte
 * past a multiple of four. Floats never have such a length, so the two are
 * told apart, and a native int8 scan reads the codes and passes over the tail.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let kept = packCodes(new Float32Array([1, 0, -1, 0]))
 * equal([...kept], [127, 0, 129, 0, 1])
 * equal([...vectorIn(kept)], [127, 0, -127, 0])
 * equal([widthOf(kept), widthOf(pack(new Float32Array(4)))], [4, 4])
 * ```
 */
export let packCodes = (v: Float32Array | Int8Array): Uint8Array => {
  let tail = 4 - (v.length + 3) % 4
  let out = new Uint8Array(v.length + tail).fill(tail)
  out.set(coded(v))
  return out
}

let isCodes = (bytes: Uint8Array) => bytes.byteLength % 4 == 1

/** The dimension of the vector a row's blob holds, as floats or as codes. */
export let widthOf = (bytes: Uint8Array): number =>
  isCodes(bytes)
    ? bytes.byteLength - bytes[bytes.byteLength - 1]
    : bytes.byteLength / 4

/** The vector a row's blob holds: its floats, or its codes, which point the
 * same way give or take a step. It may share the bytes, so it is for reading. */
export let vectorIn = (bytes: Uint8Array): Float32Array | Int8Array =>
  isCodes(bytes)
    ? new Int8Array(bytes.buffer, bytes.byteOffset, widthOf(bytes))
    : floats(bytes)
