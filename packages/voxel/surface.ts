// Heightfield ground as triangles, one chunk at a time. A column's top is a
// quad, and each side it shows above a lower neighbour is a quad per layer (a
// band, then earth, then rock). Flat, open tops of one height and one kind
// merge into larger quads; a material that tints each voxel by its cell
// (three/soft.ts) still draws each one, so a merge costs nothing you can see.
// A chunk is meshed from its patch (ground.ts), the ground grown alone with a
// column more all round it, about the chunk's own north-west corner, so its
// numbers stay small however far out it lies. Each column is coloured as its
// region's paint says, blended with the next region's near a border. Its edges
// hang a skirt a few metres down, so a neighbour drawn at a coarser voxel
// (stream.ts) never shows a crack between them.
import { NONE, type Patch, SPAN_UNIT } from './ground.ts'
import { LAND, type Out, quad, rgb, type Vec } from './mesh.ts'

/** A region's colours, by what tops a column: its top, the band under that,
 * the earth under the band, and the rock beneath. */
export type Paint = {
  tops: Record<number, number>
  band: Record<number, number>
  earth: Record<number, number>
  rock: (top: number) => number
}

/** How ground is coloured: each region's paint, and the rock of a cave or a
 * bridge. */
export type Skin = {
  paint: (region: string) => Paint
  /** a cave's walls and floor */
  stone?: number
  /** the underside of a roof or a bridge */
  underside?: number
}

// A face no corner of which is shaded.
let OPEN: [number, number, number, number] = [3, 3, 3, 3]
// How far a chunk's skirt hangs below the lower of its edge and the ground
// beyond, in metres: past the most two details of one hill part by.
let SKIRT = 3
let UP = [0, 1, 0, 0]

// A colour, drifted by the column's hue: lusher or drier by a little.
let drift = ([r, g, b]: Vec, hue: number): Vec => {
  let d = (hue - 0.5) * 0.22
  return [r * (1 - d * 0.6), g * (1 + d * 0.25), b * (1 - d)]
}

/** Write a patch's chunk of ground into `o`, about the chunk's north-west
 * corner, a cave's roof into `roof`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { LAND, out } from './mesh.ts'
 * // One column 1 m up: its top is a quad, its four sides hang as a skirt.
 * let p = {
 *   ci: 0, ck: 0, voxel: 1, n: 3,
 *   layers: [new Int16Array(9).fill(1)],
 *   top: new Uint8Array(1), hue: new Float32Array(1),
 *   region: new Uint8Array(1), other: new Uint8Array(1),
 *   share: new Uint8Array([255]), regions: ['meadow'],
 * }
 * let green = {
 *   tops: { 0: 0x55aa44 }, band: { 0: 0x448833 }, earth: { 0: 0x885533 },
 *   rock: () => 0x888888,
 * }
 * let mesh = groundMesh(p, { paint: () => green }, out())
 * assertEquals(mesh.idx.length, 5 * 6)
 * // Every face is land, which is never seen through.
 * assertEquals(mesh.edge.every((e, n) => n % 4 != 3 || e == LAND), true)
 * ```
 */
export let groundMesh = (p: Patch, skin: Skin, o: Out, roof = o): Out => {
  let first = o.edge.length
  let V = p.voxel, N = p.n, C = N - 2
  let pals = p.regions.map(skin.paint)
  // Column (i, k) of the chunk, from -1 to C, as its patch has it.
  let H = (i: number, k: number) => p.layers[0][i + 1 + (k + 1) * N]
  let R = (i: number, k: number) => {
    let j = i + 1 + (k + 1) * N
    return p.span?.[j] ? p.span[j] * SPAN_UNIT / V : p.layers[1]?.[j] ?? NONE
  }
  let F = (i: number, k: number) => p.layers[2]?.[i + 1 + (k + 1) * N] ?? NONE
  let B = (i: number, k: number) => !!p.span?.[i + 1 + (k + 1) * N]
  let upper = (i: number, k: number) => R(i, k) != NONE && !B(i, k) ? roof : o
  // A colour of a column's region's look, `of` its palette, blended with the
  // next region's by how much the column is its own.
  let tint = (
    i: number,
    k: number,
    of: (pal: Paint, t: number) => number,
  ) => {
    let j = i + k * C, t = p.top[j]
    let a = rgb(of(pals[p.region[j]], t))
    let s = 0.5 + p.share[j] / 510
    if (s < 1) {
      let b = rgb(of(pals[p.other[j]], t))
      a = [
        a[0] * s + b[0] * (1 - s),
        a[1] * s + b[1] * (1 - s),
        a[2] * s + b[2] * (1 - s),
      ]
    }
    return drift(a, p.hue[j])
  }
  let round = V * 0.16
  // How deep the green band and the earth under it run, in voxels.
  let band = Math.max(1, Math.round(0.5 / V))
  let earth = Math.max(band + 1, Math.round(2 / V))

  // Tops. A column is merged with its neighbours when nothing about it needs
  // a corner of its own: no edge to round, no shade in a corner, and it is not
  // on the chunk's edge, where every corner meets the neighbour's, so no crack
  // opens between the two; and when it is all its own region's.
  let merge = new Int32Array(C * C).fill(-1)
  let single: [number, number][] = []
  for (let k = 0; k < C; k++) {
    for (let i = 0; i < C; i++) {
      let h = H(i, k), j = i + k * C
      if (h == NONE) continue
      let open = H(i - 1, k) >= h && H(i + 1, k) >= h && H(i, k - 1) >= h &&
        H(i, k + 1) >= h
      let shaded = H(i - 1, k) > h || H(i + 1, k) > h || H(i, k - 1) > h ||
        H(i, k + 1) > h || H(i - 1, k - 1) > h || H(i + 1, k - 1) > h ||
        H(i - 1, k + 1) > h || H(i + 1, k + 1) > h
      let edge = !i || !k || i == C - 1 || k == C - 1
      if (open && !shaded && !edge && p.share[j] == 255) {
        merge[j] = (h * 32 + p.top[j]) * 256 + p.region[j] +
          (R(i, k) == NONE ? 0 : B(i, k) ? 0x20000000 : 0x10000000)
      } else single.push([i, k])
    }
  }
  let colour = (i: number, k: number) => tint(i, k, (pal, t) => pal.tops[t])
  let done = new Uint8Array(C * C)
  for (let dk = 0; dk < C; dk++) {
    for (let di = 0; di < C; di++) {
      let key = merge[di + dk * C]
      if (key < 0 || done[di + dk * C]) continue
      let w = 1
      while (
        di + w < C && merge[di + w + dk * C] == key &&
        !done[di + w + dk * C]
      ) w++
      let d = 1
      grow: while (dk + d < C) {
        for (let x = 0; x < w; x++) {
          let j = di + x + (dk + d) * C
          if (merge[j] != key || done[j]) break grow
        }
        d++
      }
      for (let z = 0; z < d; z++) {
        for (let x = 0; x < w; x++) done[di + x + (dk + z) * C] = 1
      }
      let h = H(di, dk)
      let c = [
        ...colour(di, dk),
        ...colour(di + w - 1, dk),
        ...colour(di + w - 1, dk + d - 1),
        ...colour(di, dk + d - 1),
      ]
      quad(
        upper(di, dk),
        [di * V, h * V, dk * V],
        1,
        w * V,
        d * V,
        1,
        c,
        [0, 0, 0, 0],
        round,
        OPEN,
        V,
      )
    }
  }
  for (let [i, k] of single) {
    let h = H(i, k)
    let up = (a: number, b: number) => H(a, b) > h ? 1 : 0
    // Ambient occlusion: a corner shaded by the columns that rise around it.
    let ao = (si: number, sk: number) => {
      let s1 = up(i + si, k), s2 = up(i, k + sk)
      return s1 && s2 ? 0 : 3 - (s1 + s2 + up(i + si, k + sk))
    }
    let c = colour(i, k)
    let rim: [number, number, number, number] = [
      H(i - 1, k) < h ? 1 : 0,
      H(i + 1, k) < h ? 1 : 0,
      H(i, k - 1) < h ? 1 : 0,
      H(i, k + 1) < h ? 1 : 0,
    ]
    quad(
      upper(i, k),
      [i * V, h * V, k * V],
      1,
      V,
      V,
      1,
      [...c, ...c, ...c, ...c],
      rim,
      round,
      [ao(-1, -1), ao(1, -1), ao(1, 1), ao(-1, 1)],
      V,
    )
  }

  // Sides: what a column shows above each lower neighbour, one quad per layer:
  // its face on axis `axis` (0 or 2) looking `sign` way, at (x, z) in the
  // chunk, from `from` up to `to` voxels, darker at its foot, and rounded
  // along its top and where the ground past a corner is lower still.
  let SIDES: [number, number, number, number][] = [
    [-1, 0, 0, -1],
    [1, 0, 0, 1],
    [0, -1, 2, -1],
    [0, 1, 2, 1],
  ]
  let side = (
    i: number,
    k: number,
    [x, z, axis, sign]: [number, number, number, number],
    from: number,
    to: number,
  ) => {
    let h = H(i, k)
    let layers: [number, number, Vec][] = [
      [h - band, h, tint(i, k, (pal, t) => pal.band[t])],
      [h - earth, h - band, tint(i, k, (pal, t) => pal.earth[t])],
      [-Infinity, h - earth, tint(i, k, (pal, t) => pal.rock(t))],
    ]
    // The two columns beside this face, along it: a corner is rounded where
    // the one past it is lower still.
    let [ai, ak] = axis == 0 ? [0, 1] : [1, 0]
    for (let [y0, y1, c] of layers) {
      let lo = Math.max(y0, from), hi = Math.min(y1, to)
      if (hi <= lo) continue
      // Darker toward the foot of a wall, where the lower ground meets it.
      let foot = lo == from ? 0.72 : 1
      let cs = [
        ...c.map((x) => x * foot),
        ...c.map((x) => x * foot),
        ...c,
        ...c,
      ]
      let rim: [number, number, number, number] = [
        H(i - ai, k - ak) <= lo ? 1 : 0,
        H(i + ai, k + ak) <= lo ? 1 : 0,
        0,
        hi == h ? 1 : 0,
      ]
      // Axis x faces run along z then y; axis z faces along x then y.
      quad(
        upper(i, k),
        [x * V, lo * V, z * V],
        axis,
        V,
        (hi - lo) * V,
        sign,
        cs,
        rim,
        round,
        OPEN,
        V,
      )
    }
  }
  // A skirt begins exactly at the bottom of the exposed face. Tucking it
  // below that face leaves daylight when the next chunk is a coarser step
  // down. A level run shares a single skirt, lit like the land above it.
  let hem = (si: number, sk: number, axis: number, sign: number) => {
    let edge = (n: number) => {
      let i = si ? (si < 0 ? 0 : C - 1) : n
      let k = sk ? (sk < 0 ? 0 : C - 1) : n
      let h = H(i, k), other = H(i + si, k + sk)
      let bridge = B(i, k)
      let top = bridge || other == NONE ? h : Math.min(h, other)
      return { i, k, h, top, bridge, into: upper(i, k) }
    }
    for (let n = 0; n < C;) {
      let a = edge(n++), b = a
      if (a.h == NONE) continue
      while (n < C) {
        let next = edge(n)
        if (
          next.h == NONE || next.top != a.top || next.bridge != a.bridge ||
          next.into != a.into ||
          p.top[next.i + next.k * C] != p.top[a.i + a.k * C]
        ) break
        b = next
        n++
      }
      let depth = a.bridge ? 0.5 : SKIRT
      let c = colour(a.i, a.k), d = colour(b.i, b.k)
      let x = a.i + Math.max(si, 0), z = a.k + Math.max(sk, 0)
      quad(
        a.into,
        [x * V, a.top * V - depth, z * V],
        axis,
        (1 + b.i - a.i + b.k - a.k) * V,
        depth,
        sign,
        [...c, ...d, ...d, ...c],
        [0, 0, 0, 0],
        round,
        OPEN,
        V,
      )
      a.into.nrm.splice(-16, 16, ...UP, ...UP, ...UP, ...UP)
    }
  }
  for (let dir of SIDES) hem(...dir)
  for (let k = 0; k < C; k++) {
    for (let i = 0; i < C; i++) {
      let h = H(i, k)
      for (let [si, sk, axis, sign] of SIDES) {
        let nh = H(i + si, k + sk)
        let face: [number, number, number, number] = [
          axis == 0 && sign > 0 ? i + 1 : i,
          axis == 2 && sign > 0 ? k + 1 : k,
          axis,
          sign,
        ]
        if (h != NONE && nh < h) {
          let from = nh == NONE ? F(i + si, k + sk) : nh
          // A cave clips the wall at its ceiling; it still has exposed rock
          // above the neighbouring surface, even when both columns have caves.
          if (R(i, k) != NONE) from = Math.max(from, R(i, k))
          side(i, k, face, from, h)
        }
      }
    }
  }
  // The lower floor and underside use the same heights movement reads. Only
  // a cave roof fades; a bridge deck and its underside stay in solid ground.
  let stone = rgb(skin.stone ?? 0x736d66)
  let underside = rgb(skin.underside ?? 0x625f5c)
  let plane = (
    height: (i: number, k: number) => number,
    into: Out,
    sign: number,
    color: Vec,
  ) => {
    let done = new Uint8Array(C * C)
    for (let k = 0; k < C; k++) {
      for (let i = 0; i < C; i++) {
        let h = height(i, k), j = i + k * C
        if (h == NONE || done[j]) continue
        let w = 1
        while (i + w < C && height(i + w, k) == h && !done[j + w]) w++
        let d = 1
        grow: while (k + d < C) {
          for (let x = 0; x < w; x++) {
            let q = i + x + (k + d) * C
            if (height(i + x, k + d) != h || done[q]) break grow
          }
          d++
        }
        for (let z = 0; z < d; z++) {
          for (let x = 0; x < w; x++) done[i + x + (k + z) * C] = 1
        }
        quad(
          into,
          [i * V, h * V, k * V],
          1,
          w * V,
          d * V,
          sign,
          [...color, ...color, ...color, ...color],
          [0, 0, 0, 0],
          round,
          OPEN,
          V,
        )
      }
    }
  }
  if (p.layers[2]) {
    plane(F, o, 1, stone)
    plane((i, k) => B(i, k) ? NONE : R(i, k), roof, -1, underside)
    plane((i, k) => B(i, k) ? R(i, k) : NONE, o, -1, underside)
  }
  for (let k = 0; k < C; k++) {
    for (let i = 0; i < C; i++) {
      let f = F(i, k), r = R(i, k)
      if (f == NONE) continue
      for (let [si, sk, axis, sign] of SIDES) {
        let next = F(i + si, k + sk)
        let neighbour = H(i + si, k + sk)
        if (
          B(i, k) && next == NONE &&
          neighbour < r - Math.round(0.5 / V)
        ) continue
        if (next == NONE && H(i, k) == NONE && neighbour > f) continue
        let lo = next == NONE ? f : next
        let hi = next == NONE ? r != NONE ? r : Math.max(f, neighbour) : f
        if (hi <= lo) continue
        let x = axis == 0 && sign > 0 ? i + 1 : i
        let z = axis == 2 && sign > 0 ? k + 1 : k
        quad(
          o,
          [x * V, lo * V, z * V],
          axis,
          V,
          (hi - lo) * V,
          sign,
          [...stone, ...stone, ...stone, ...stone],
          [0, 0, 0, 0],
          round,
          OPEN,
          V,
        )
      }
    }
  }
  // Seen through, land would show the sky under it (mesh.ts `LAND`).
  for (let n = first + 3; n < o.edge.length; n += 4) o.edge[n] = LAND
  return o
}
