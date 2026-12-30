// Small blocks scattered over a voxel world: shingles, leaves, petals, moss.
// Each is a row saying where one block stands, so a tree of thousands costs
// one shared cube and a row apiece (three/scatter.ts draws them). Everything
// here is plain values, made from the random numbers it is handed.
import { key, unkey, type Vec, type Vox } from './mesh.ts'

/** One block: its middle and size in metres, its turn in radians
 * (leaned about x and z, then turned about the upright y), its
 * sRGB colour, and how far the wind carries it, in metres. */
export type Bit = { at: Vec; size: Vec; turn?: Vec; hex: number; bend?: number }

/** Numbers in [0, 1), one a call. */
export type Roll = () => number

/** A colour made lighter or darker, `k` times as bright.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(tinted(0x804020, 0.5), 0x402010)
 * assertEquals(tinted(0xff8000, 2), 0xffff00)
 * ```
 */
export let tinted = (hex: number, k: number): number =>
  [16, 8, 0].reduce(
    (n, s) => n | Math.min(255, Math.round((hex >> s & 255) * k)) << s,
    0,
  )

let pick = <T>(r: Roll, xs: readonly T[]) => xs[Math.floor(r() * xs.length)]
let vary = (r: Roll, hex: number, by = 0.3) =>
  tinted(hex, 1 - by / 2 + r() * by)
let times = <T>(n: number, f: (i: number) => T): T[] =>
  Array.from({ length: Math.max(0, Math.round(n)) }, (_, i) => f(i))

/** Bits moved by `at`, after `turn` quarter turns about the upright. */
export let moveBits = (bits: Bit[], at: Vec, turn = 0): Bit[] => {
  let a = turn * Math.PI / 2, c = Math.cos(a), s = Math.sin(a)
  return bits.map((b) => ({
    ...b,
    at: [
      at[0] + b.at[0] * c + b.at[2] * s,
      at[1] + b.at[1],
      at[2] - b.at[0] * s + b.at[2] * c,
    ],
    turn: [b.turn?.[0] ?? 0, (b.turn?.[1] ?? 0) + a, b.turn?.[2] ?? 0],
  }))
}

/** The four ways a voxel roof can fall. */
let FALLS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

/** Shingles over a stepped voxel roof: one on every stair whose colour is a
 * roof's (`tiled`), leaning down the way the roof falls, so the stairs read as
 * a slope. `leafy` is the chance a shingle carries a clump of moss.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { box } from './mesh.ts'
 * let stairs = new Map()
 * for (let y = 0; y < 3; y++) box(stairs, [y, y, 0], [y, y, 1], 0xaa0000)
 * let laid = shingles(stairs, 0.5, [0, 0, 0], (c) => c == 0xaa0000, {
 *   hexes: [0x2a8f86], moss: [0x7fa02c], leafy: 0, r: () => 0.5,
 * })
 * assertEquals(laid.length, 6)
 * ```
 */
export let shingles = (
  vox: Vox,
  size: number,
  at: Vec,
  tiled: (hex: number) => boolean,
  { hexes, moss, leafy, r }: {
    hexes: readonly number[]
    moss: readonly number[]
    leafy: number
    r: Roll
  },
): Bit[] => {
  let roof = (x: number, y: number, z: number) => {
    let c = vox.get(key(x, y, z))
    return c != null && tiled(c)
  }
  let bits: Bit[] = []
  for (let [k, hex] of vox) {
    if (!tiled(hex)) continue
    let [x, y, z] = unkey(k)
    if (vox.has(key(x, y + 1, z))) continue
    for (let [dx, dz] of FALLS) {
      let below = roof(x + dx, y - 1, z + dz)
      let above = roof(x - dx, y + 1, z - dz)
      if (vox.has(key(x + dx, y, z + dz)) || !(below || above)) continue
      // The stair's outer edge: the slope runs along these.
      let mid: Vec = [
        at[0] + (x + 0.5 + dx * 0.5) * size,
        at[1] + (y + 1) * size + r() * size * 0.06,
        at[2] + (z + 0.5 + dz * 0.5) * size,
      ]
      let lean = Math.PI / 4 - 0.1
      let wide = size * 1.02, long = size * 1.6
      bits.push({
        at: mid,
        size: dx ? [long, size * 0.22, wide] : [wide, size * 0.22, long],
        turn: dx ? [0, 0, -dx * lean] : [dz * lean, 0, 0],
        hex: vary(r, pick(r, hexes), 0.42),
      })
      if (r() < (below && above ? leafy : leafy * 3)) {
        bits.push(...tuft(r, [mid[0], mid[1] + size * 0.3, mid[2]], size, moss))
      }
    }
  }
  return bits
}

/** A clump of leaves about `s` metres across. */
export let tuft = (
  r: Roll,
  [x, y, z]: Vec,
  s: number,
  hexes: readonly number[],
  n = 4,
  bend = 0,
): Bit[] =>
  times(n, () => {
    let w = s * (0.4 + r() * 0.35)
    return {
      at: [
        x + (r() - 0.5) * s,
        y + (r() - 0.35) * s * 0.6,
        z + (r() - 0.5) * s,
      ],
      size: [w, w * 0.8, w],
      turn: [0, r() * 1.5, 0],
      hex: vary(r, pick(r, hexes), 0.45),
      bend,
    }
  })

/** A foxglove: bells up a stem, fewer and smaller toward its tip. */
export let foxglove = (
  r: Roll,
  [x, y, z]: Vec,
  petals: readonly number[],
  leaves: readonly number[],
): Bit[] => {
  let tall = 0.6 + r() * 0.5, hex = pick(r, petals)
  return [
    {
      at: [x, y + tall / 2, z],
      size: [0.04, tall, 0.04],
      hex: leaves[0],
      bend: 0.02,
    },
    ...times(8, (i): Bit => ({
      at: [
        x + Math.sin(i * 3.9) * 0.07,
        y + tall * (0.36 + i * 0.085),
        z + Math.cos(i * 3.9) * 0.07,
      ],
      size: [0.15 - i * 0.011, 0.12, 0.14 - i * 0.01],
      turn: [0, i, 0],
      hex: vary(r, hex),
      bend: 0.02 + i * 0.004,
    })),
    ...tuft(r, [x, y + 0.08, z], 0.36, leaves, 3),
  ]
}

/** A spotted mushroom `s` times half a metre tall. */
export let toadstool = (r: Roll, [x, y, z]: Vec, s: number): Bit[] => [
  {
    at: [x, y + 0.2 * s, z],
    size: [0.14 * s, 0.4 * s, 0.14 * s],
    hex: 0xf5e4c0,
  },
  {
    at: [x, y + 0.43 * s, z],
    size: [0.52 * s, 0.13 * s, 0.52 * s],
    hex: 0xc52d21,
  },
  {
    at: [x, y + 0.53 * s, z],
    size: [0.36 * s, 0.1 * s, 0.36 * s],
    hex: 0xe03826,
  },
  ...times(5, (i): Bit => ({
    at: [
      x + Math.sin(i * 1.26 + r()) * 0.17 * s,
      y + 0.53 * s,
      z + Math.cos(i * 1.26) * 0.17 * s,
    ],
    size: [0.08 * s, 0.09 * s, 0.08 * s],
    hex: 0xffedcc,
  })),
]

/** An awning in stripes, `wide` metres across, its back edge at the origin and
 * falling toward +z. */
export let awning = (wide: number, hexes: readonly [number, number]): Bit[] => {
  let n = Math.max(3, Math.round(wide / 0.3)), w = wide / n
  return times(n, (i) => i).flatMap((i): Bit[] => {
    let x = (i + 0.5) * w - wide / 2, hex = hexes[i & 1]
    return [
      { at: [x, -0.2, 0.55], size: [w, 0.07, 1.2], turn: [0.34, 0, 0], hex },
      { at: [x, -0.52, 1.12], size: [w, 0.24, 0.06], hex, bend: 0.015 },
    ]
  })
}

/** What a great willow is made of. */
export type Willow = {
  bark: readonly number[]
  leaves: readonly number[]
  /** the trunk's height to its crown, in metres */
  tall: number
  /** each bough: which way it reaches, in radians from +x toward +z, and how
   * far, in metres */
  boughs: readonly (readonly [way: number, reach: number])[]
  /** the lowest a frond hangs, in metres over the foot */
  clear: number
  /** how thickly it is in leaf, 1 being full */
  full: number
  r: Roll
}

/** A great willow standing at the origin: a ridged trunk on spreading roots,
 * boughs reaching out over a square, and fronds hanging from them. Its wood
 * and its leaves come apart, so a page can let only the wood cast a shadow. */
export let willow = (w: Willow): { wood: Bit[]; leaves: Bit[] } => {
  let { r, tall, bark } = w
  let wood: Bit[] = [], leaves: Bit[] = []
  let lean = (y: number) => 0.3 * Math.sin(y * 0.6)
  let girth = (y: number) => 0.85 + 0.75 * Math.exp(-y * 0.75)
  let step = 0.42
  for (let y = 0; y < tall; y += step) {
    let g = girth(y), x = lean(y), n = Math.round(g * 9)
    wood.push({
      at: [x, y + step / 2, 0],
      size: [g * 1.75, step * 1.04, g * 1.75],
      turn: [0, 0.4, 0],
      hex: tinted(bark[0], 0.75),
    })
    for (let i = 0; i < n; i++) {
      let a = i / n * Math.PI * 2 + (y * 0.13), out = g + (r() - 0.5) * 0.12
      wood.push({
        at: [x + Math.cos(a) * out, y + r() * 0.3, Math.sin(a) * out],
        size: [0.34, 0.5 + r() * 0.5, 0.3],
        turn: [0, Math.PI / 2 - a, 0],
        hex: vary(r, pick(r, bark), 0.5),
      })
      if (r() < 0.1) {
        leaves.push(...tuft(
          r,
          [x + Math.cos(a) * (out + 0.16), y, Math.sin(a) * (out + 0.16)],
          0.42,
          w.leaves,
          3,
        ))
      }
    }
  }
  // The roots, sinking as they run out.
  for (let j = 0; j < 8; j++) {
    let a = j / 8 * Math.PI * 2 + r() * 0.5
    for (let i = 0; i < 7; i++) {
      let d = 1.2 + i * 0.22, h = 0.85 * Math.exp(-i * 0.45)
      let b = a + Math.sin(i * 0.8 + j) * 0.12
      wood.push({
        at: [Math.cos(b) * d, h / 2 - 0.05, Math.sin(b) * d],
        size: [0.34, h + 0.1, 0.32],
        turn: [0, -b, 0],
        hex: vary(r, pick(r, bark), 0.4),
      })
    }
  }
  for (let [way, reach] of w.boughs) {
    let n = Math.round(reach / 0.36), top = tall - 0.5
    for (let i = 0; i < n; i++) {
      let k = i / n, d = i * 0.36, a = way + Math.sin(i * 0.23) * 0.1
      let x = lean(tall) + Math.cos(a) * d, z = Math.sin(a) * d
      let y = top + Math.sin(k * Math.PI * 0.72) * reach * 0.17
      let s = 0.95 * (1 - k) + 0.2
      wood.push({
        at: [x, y, z],
        size: [0.52, s, s],
        turn: [0, -a, 0.32 * (0.55 - k)],
        hex: vary(r, pick(r, bark), 0.45),
      })
      if (k < 0.16) continue
      let spread = 0.7 + k * 1.5
      for (let j = 0; j < 5 * w.full; j++) {
        leaves.push(...tuft(
          r,
          [
            x + (r() - 0.5) * spread * 2,
            y - 0.15 + r() * 1.1,
            z + (r() - 0.5) * spread * 2,
          ],
          0.8,
          w.leaves,
          4,
          0.02,
        ))
      }
      for (let j = 0; j < 5 * w.full; j++) {
        let fx = x + (r() - 0.5) * spread * 1.8
        let fz = z + (r() - 0.5) * spread * 1.8
        let end = w.clear + r() ** 0.45 * (y - w.clear)
        let links = Math.floor((y - end) / 0.24)
        for (let l = 0; l < links; l++) {
          let thin = 1 - l / links * 0.45
          leaves.push({
            at: [
              fx + Math.sin(l * 0.5 + j) * 0.05,
              y - l * 0.24,
              fz + Math.cos(l * 0.7) * 0.05,
            ],
            size: [0.13 * thin, 0.25, 0.12 * thin],
            turn: [0, l * 0.6, 0],
            hex: vary(r, pick(r, w.leaves), 0.4),
            bend: 0.02 + l * 0.012,
          })
        }
      }
    }
  }
  return { wood, leaves }
}

/** A ring of stones above two piers. The centre of the opening is
 * over the origin. Sink the feet below uneven ground with `foot`. */
export let arch = (
  r: Roll,
  radius: number,
  rise: number,
  stone: number,
  foot = 0,
  piers: readonly (-1 | 1)[] = [-1, 1],
): Bit[] => {
  let w = radius * .46
  let ring = times(13, (i): Bit => {
    let a = i * Math.PI / 12
    return {
      at: [radius * Math.cos(a), rise + radius * Math.sin(a), 0],
      size: [w, radius * .25, w * 1.28],
      turn: [0, 0, a],
      hex: vary(r, stone),
    }
  })
  let step = (rise + foot) / 8
  return [
    ...ring,
    ...piers.flatMap((side) =>
      times(
        8,
        (i): Bit => ({
          at: [side * radius, step * (i + .5) - foot, 0],
          size: [w, step * .98, w * 1.38],
          hex: vary(r, stone),
        }),
      )
    ),
  ]
}

/** A stand of reeds or grass. Bend only the tips, so the roots stay planted. */
export let reeds = (
  r: Roll,
  [x, y, z]: Vec,
  h: number,
  colour: number,
  n = 5,
): Bit[] =>
  times(n, () => {
    let tall = h * (.5 + r() * .65), w = .026 + h * .035
    return {
      at: [x + (r() - .5) * h * .76, y + tall * .45, z + (r() - .5) * h * .58],
      size: [w, tall, w * 1.3],
      hex: vary(r, colour, .5),
      turn: [r() * .22 - .11, 0, r() * .46 - .23],
      bend: tall * .1,
    }
  })

let carving = (at: Vec, size: Vec, hex: number, tilt = 0): Bit => ({
  at,
  size,
  hex,
  turn: [0, 0, tilt],
})

// Both surrounds stand at the bottom centre of the opening, facing +z.
// Keep the full rectangular passage clear, even under the spring of the arch.
export let portal = (
  wide: number,
  tall: number,
  timber: number,
  stone: number,
): Bit[] => {
  let half = wide / 2, span = half + .13, rise = Math.min(.38, span * .38)
  let bits = [carving([0, tall + .083, .068], [wide + .54, .166, .159], timber)]
  for (let a of [-1, 1]) {
    let x = a * span
    bits.push(
      carving([x, tall / 2, .05], [.21, tall, .14], timber),
      carving([x, tall / 2, .129], [.084, tall, .036], tinted(timber, 1.32)),
      carving([x, .145, .09], [.255, .29, .22], stone),
      carving([x, .32, .109], [.252, .06, .242], tinted(stone, 1.18)),
      carving([x, tall - .057, .099], [.255, .114, .232], stone),
      carving([x, tall - .172, .15], [.108, .108, .05], 0xf0ad53, Math.PI / 4),
    )
  }
  let n = Math.min(8, Math.ceil(span / .24)), step = span / (n + .5)
  for (let i = -n; i <= n; i++) {
    let t = i * step / span, slope = -2 * rise * t / span
    bits.push(
      carving(
        [t * span, tall + .137 + rise * (1 - t * t), .132],
        [step * Math.hypot(1, slope) * .965, i ? .204 : .297, i ? .164 : .23],
        tinted(stone, i ? 1 - .09 * (Math.abs(i) % 3) : 1.22),
        Math.atan(slope),
      ),
    )
  }
  return bits
}

export let casement = (
  wide: number,
  tall: number,
  timber: number,
  trim: number,
  r: Roll,
): Bit[] => {
  let bits = [
    carving([0, tall + .064, .07], [wide + .34, .128, .16], timber),
    carving([0, -.156, .261], [wide + .27, .175, .139], timber),
    carving([0, -.088, .32], [wide + .31, .049, .067], tinted(trim, 1.36)),
  ]
  for (let a of [-1, 1]) {
    let x = a * (wide / 2 + .25)
    for (let i of [-1, 0, 1]) {
      bits.push(
        carving(
          [x + i * .155, tall / 2, .255],
          [.148, tall, .055],
          vary(r, trim),
        ),
      )
    }
    for (let y of [.16, .84]) {
      bits.push(
        carving([x, tall * y, .298], [.49, .082, .055], timber),
        carving([x - a * .16, tall * y, .339], [.05, .05, .033], 0xe8ab59),
      )
    }
    let run = Math.min(.35, tall * .52)
    bits.push(
      carving(
        [x, tall / 2, .295],
        [.063, Math.hypot(run, tall * .68), .051],
        tinted(timber, 1.28),
        a * Math.atan(run / (tall * .68)),
      ),
    )
  }
  let n = Math.min(8, Math.ceil(wide / .23)),
    bloom = pick(r, [0xff6858, 0xffaf45, 0xe94f89])
  for (let i = 0; i < n; i++) {
    let x = wide * ((i + .5) / n - .5), y = .018 + r() * .114
    bits.push(
      ...tuft(r, [x, .008, .279], .206, [0x578446, 0x86b646, 0xb5cd50], 3),
      carving([x, y, .335], [.113, .098, .103], vary(r, bloom), r()),
      carving([x, y + .024, .391], [.046, .046, .036], 0xffef95),
    )
  }
  return bits
}
