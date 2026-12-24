// The scan of held int8 codes against a query (./held.ts): each vector's dot
// product with the query, times its scale. `scores` is plain JavaScript and
// runs anywhere. `simd` is the same scan in WebAssembly, about five times as
// fast (620,000 vectors of 384 dimensions: 55 ms against 320), for a process
// that may compile a module from bytes, which a Worker may not.

/** The first `size` coded vectors' scores against `query`. */
export type Scan = (
  query: Float32Array,
  codes: Int8Array,
  scales: Float32Array,
  size: number,
) => Float64Array

/** The scan in JavaScript. Four vectors share a pass over the query, which V8
 * runs nearly twice as fast as one at a time, and each one's sum is still its
 * own terms in order, so a vector scores the same to the last bit however many
 * are scored beside it. */
export let scores: Scan = (query, codes, scales, size) => {
  let out = new Float64Array(size)
  let dim = query.length, i = 0
  for (; i + 4 <= size; i += 4) {
    let a = 0, b = 0, c = 0, d = 0
    let p = i * dim, q = p + dim, r = q + dim, s = r + dim
    for (let j = 0; j < dim; j++) {
      let x = query[j]
      a += x * codes[p + j]
      b += x * codes[q + j]
      c += x * codes[r + j]
      d += x * codes[s + j]
    }
    out[i] = scales[i] * a
    out[i + 1] = scales[i + 1] * b
    out[i + 2] = scales[i + 2] * c
    out[i + 3] = scales[i + 3] * d
  }
  for (; i < size; i++) {
    let a = 0, p = i * dim
    for (let j = 0; j < dim; j++) a += query[j] * codes[p + j]
    out[i] = scales[i] * a
  }
  return out
}

// The module, assembled here so it needs no build step or binary file.
// Parameters: 0 the query (i16), 1 the codes (i8), 2 the scales (f32), 3 the
// scores (f64), 4 how many vectors, 5 the dimension, 6 the query's step (f64).
// Locals: 7 the coordinate, 8 the four running sums, 9 sixteen codes.
let v = (...op: number[]) => [0xfd, ...op]
let get = (i: number) => [0x20, i]
let set = (i: number) => [0x21, i]
let int = (n: number) => [0x41, n]
let bump = (i: number, n: number) => [...get(i), ...int(n), 0x6a, ...set(i)]
// sums += dot(widen(codes), query[j + offset / 2 ..]): i16x8.extend_i8x16_s
// (low 0x87, high 0x88), v128.load, i32x4.dot_i16x8_s, i32x4.add.
let half = (widen: number, offset: number) => [
  ...get(8),
  ...get(9),
  ...v(widen, 1),
  ...[...get(0), ...get(7), ...int(1), 0x74, 0x6a, ...v(0, 0, offset)],
  ...v(0xba, 1),
  ...v(0xae, 1),
  ...set(8),
]
let lane = (n: number) => [...get(8), ...v(0x1b, n)]
let body = [
  ...[2, 1, 0x7f, 2, 0x7b],
  ...[0x02, 0x40, ...get(4), 0x45, 0x0d, 0], // none: leave
  ...[0x03, 0x40], // each vector
  ...[...v(12, ...Array(16).fill(0)), ...set(8), ...int(0), ...set(7)],
  ...[0x03, 0x40], // each sixteen coordinates
  ...[...get(1), ...v(0, 0, 0), ...set(9)],
  ...[...half(0x87, 0), ...half(0x88, 16)],
  ...[...bump(1, 16), ...bump(7, 16)],
  ...[...get(7), ...get(5), 0x49, 0x0d, 0, 0x0b],
  // *out = sum * scale * step
  ...get(3),
  ...[...lane(0), ...lane(1), 0x6a, ...lane(2), 0x6a, ...lane(3), 0x6a, 0xb7],
  ...[...get(2), 0x2a, 2, 0, 0xbb, 0xa2, ...get(6), 0xa2, 0x39, 3, 0],
  ...[...bump(2, 4), ...bump(3, 8)],
  ...[...get(4), ...int(1), 0x6b, 0x22, 4, 0x0d, 0],
  ...[0x0b, 0x0b, 0x0b],
]
let leb = (n: number): number[] =>
  n < 128 ? [n] : [n & 127 | 128, ...leb(n >> 7)]
let section = (id: number, b: number[]) => [id, ...leb(b.length), ...b]
let PAGES = 16
let module = () =>
  new Uint8Array([
    ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    ...section(1, [1, 0x60, 7, ...Array(6).fill(0x7f), 0x7c, 0]),
    ...section(3, [1, 0]),
    ...section(5, [1, 0, PAGES]),
    ...section(7, [2, 1, 0x6d, 2, 0, 1, 0x66, 0, 0]),
    ...section(10, [1, ...leb(body.length), ...body]),
  ])

type Kernel = {
  m: WebAssembly.Memory
  f: (...args: number[]) => void
}
let kernel: Kernel | undefined

// Vectors copied into the module's memory at a time: few enough to stay in the
// processor's cache.
let BLOCK = 256
let align = (n: number) => (n + 15) & ~15

/** The scan in WebAssembly. The query is rounded to 16-bit steps, as fine as
 * keeps a sum inside 32 bits, so a score is within about 1e-5 of
 * {@link scores}': it picks candidates, which are then ranked by their exact
 * cosine. A width that is not a multiple of sixteen is scanned in JavaScript. */
export let simd: Scan = (query, codes, scales, size) => {
  let dim = query.length
  if (!dim || dim % 16) return scores(query, codes, scales, size)
  let out = new Float64Array(size)
  let most = query.reduce((a, x) => Math.max(a, Math.abs(x)), 0)
  if (!most) return out
  let { m, f } = kernel ??= new WebAssembly.Instance(
    new WebAssembly.Module(module()),
  ).exports as unknown as Kernel
  let step = most / Math.min(32767, Math.floor(2 ** 31 / (127 * dim)) - 1)
  let atOut = align(dim * 2)
  let block = Math.min(
    BLOCK,
    Math.floor((m.buffer.byteLength - atOut - 32) / (dim + 12)),
  )
  if (block < 1) return scores(query, codes, scales, size)
  let atScales = atOut + block * 8, atCodes = align(atScales + block * 4)
  new Int16Array(m.buffer, 0, dim).set(query.map((x) => Math.round(x / step)))
  let held = new Int8Array(m.buffer, atCodes)
  let by = new Float32Array(m.buffer, atScales, block)
  let sums = new Float64Array(m.buffer, atOut, block)
  for (let i = 0; i < size; i += block) {
    let n = Math.min(block, size - i)
    held.set(codes.subarray(i * dim, (i + n) * dim))
    by.set(scales.subarray(i, i + n))
    f(0, atCodes, atScales, atOut, n, dim, step)
    out.set(sums.subarray(0, n), i)
  }
  return out
}
