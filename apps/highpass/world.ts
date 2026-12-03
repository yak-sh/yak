/** Highpass's map: a hex valley grown from a room's seed, Lowvale at the
 * bottom and Cloudhold at the top, and where everything on it stands. Pure:
 * the same seed grows the same valley on every page and in the worker. */
import { aStar, hashOf, noise, stream } from '@yaks/game'

/** A hex in offset coordinates: column, row (odd rows shifted right). Row 0
 * is the top of the map, the high pass. */
export type Hex = [number, number]
export const COLS = 11
export const ROWS = 18

export type Ground =
  | 'meadow'
  | 'grass'
  | 'forest'
  | 'hill'
  | 'rock'
  | 'peak'
  | 'water'
  | 'bridge'

export type SiteKind =
  | 'lowvale'
  | 'tollhouse'
  | 'cloudhold'
  | 'camp'
  | 'cairn'
  | 'crevasse'
  | 'traveller'
  | 'wolves'
  | 'crows'
  | 'bandits'
  | 'ram'

export type Site = { kind: SiteKind; at: Hex; level: number }
export type Tile = { at: Hex; ground: Ground; height: number }
export type World = { seed: number; tiles: Tile[]; sites: Site[] }

export let key = ([c, r]: Hex): string => `${c},${r}`
export let inside = ([c, r]: Hex): boolean =>
  c >= 0 && c < COLS && r >= 0 && r < ROWS

let cube = ([c, r]: Hex) => {
  let q = c - (r - (r & 1)) / 2
  return [q, r, -q - r]
}
export let distance = (a: Hex, b: Hex): number => {
  let [x, y, z] = cube(a), [u, v, w] = cube(b)
  return Math.max(Math.abs(x - u), Math.abs(y - v), Math.abs(z - w))
}
const EVEN = [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]]
const ODD = [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]]
export let neighbours = ([c, r]: Hex): Hex[] =>
  ((r & 1) ? ODD : EVEN).map(([dc, dr]) => [c + dc, r + dr] as Hex).filter(
    inside,
  )
export let same = (a: Hex, b: Hex): boolean => a[0] === b[0] && a[1] === b[1]

/** Where a hex's centre sits on the ground plane, one unit across a hex. */
export let spot = ([c, r]: Hex): [number, number] => [
  (c + 0.5 * (r & 1) - (COLS - 1) / 2) * Math.sqrt(3) * 0.5,
  (r - (ROWS - 1) / 2) * 0.75,
]

export const LOWVALE: Hex = [5, ROWS - 2]
export const CLOUDHOLD: Hex = [5, 1]

let riverAt = (r: number, seed: number) =>
  5.2 + 2.2 * Math.sin(r * 0.55 + (seed % 7))

/** The valley a seed grows. */
export let grow = (seed: number): World => {
  let tiles: Tile[] = []
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      let v = r / (ROWS - 1)
      let lift = (1 - v) * 1.25 + (noise(c * 0.45, r * 0.45, seed) - 0.5) * 0.8
      let wood = noise(c * 0.7 + 9, r * 0.7, seed + 1)
      let ground: Ground, height: number
      if (r >= 6 && r <= ROWS - 3 && Math.abs(c - riverAt(r, seed)) < 0.6) {
        ground = 'water'
        height = 0.15
      } else if (lift < 0.45) {
        ground = wood > 0.62 ? 'forest' : wood > 0.38 ? 'grass' : 'meadow'
        height = 0.4
      } else if (lift < 0.75) {
        ground = wood > 0.58 ? 'forest' : 'hill'
        height = 0.6
      } else if (lift < 1.05) {
        ground = 'rock'
        height = 0.8
      } else {
        ground = 'peak'
        height = 1.05
      }
      tiles.push({ at: [c, r], ground, height })
    }
  }
  let at = (h: Hex) => tiles[h[1] * COLS + h[0]]
  let random = stream(seed)
  // Two bridges keep the far bank in reach, wherever the river runs.
  for (let r of [ROWS - 5, 9]) {
    let wet = tiles.filter((t) => t.at[1] === r && t.ground === 'water')
    for (let t of wet) Object.assign(t, { ground: 'bridge', height: 0.3 })
  }
  let sites: Site[] = []
  let taken = new Set<string>()
  let place = (kind: SiteKind, h: Hex) => {
    let t = at(h)
    if (t.ground === 'water' || t.ground === 'bridge') return false
    if (t.ground === 'peak' || t.ground === 'forest') {
      Object.assign(t, {
        ground: t.ground === 'peak' ? 'rock' : 'grass',
        height: t.ground === 'peak' ? 0.8 : 0.45,
      })
    }
    sites.push({ kind, at: h, level: levelAt(h) })
    taken.add(key(h))
    return true
  }
  place('lowvale', LOWVALE)
  place('cloudhold', CLOUDHOLD)
  for (let r of [9, 8, 10, 7]) {
    let h = ([4, 6, 3, 7] as number[]).map((c) => [c, r] as Hex).find((h) =>
      !['water', 'bridge'].includes(at(h).ground)
    )
    if (h && place('tollhouse', h)) break
  }
  let scatter = (kind: SiteKind, count: number, rows: [number, number]) => {
    for (let tries = 0; count > 0 && tries < 200; tries++) {
      let h: Hex = [
        Math.floor(random() * COLS),
        rows[0] + Math.floor(random() * (rows[1] - rows[0] + 1)),
      ]
      if (taken.has(key(h))) continue
      if (sites.some((s) => distance(s.at, h) < 2)) continue
      if (['water', 'bridge', 'peak'].includes(at(h).ground)) continue
      if (place(kind, h)) count--
    }
  }
  scatter('camp', 2, [4, 13])
  scatter('cairn', 3, [3, 14])
  scatter('crevasse', 2, [2, 9])
  scatter('traveller', 1, [6, 14])
  scatter('wolves', 3, [4, 14])
  scatter('crows', 2, [2, 12])
  scatter('bandits', 1, [7, 13])
  scatter('ram', 1, [2, 7])
  return { seed, tiles, sites }
}

/** How dangerous a hex is: 1 near Lowvale, rising toward the pass. */
export let levelAt = ([, r]: Hex): number => 1 + Math.floor((ROWS - 2 - r) / 5)

export let tileAt = (w: World, [c, r]: Hex): Tile => w.tiles[r * COLS + c]
export let siteAt = (w: World, h: Hex): Site | undefined =>
  w.sites.find((s) => same(s.at, h))

export let seedOf = (room: string): number => hashOf(`highpass/${room}`)

/** Whether a hex lies under the snow on `day`: the snowline drops a row each
 * day from the top. Lowvale never snows in. */
export let snowed = ([, r]: Hex, day: number): boolean => r < 1 + day

/** What it costs to step onto a hex: snow is twice the work, and water can't
 * be walked. */
export let cost = (w: World, h: Hex, day: number): number =>
  tileAt(w, h).ground === 'water' ? Infinity : snowed(h, day) ? 2 : 1

/** The cheapest walk from `from` to `to`, both ends included, or null. */
export let route = (
  w: World,
  from: Hex,
  to: Hex,
  day: number,
): Hex[] | null =>
  aStar<Hex, string>({
    from,
    key,
    goal: (h) => same(h, to),
    neighbours: (h) =>
      neighbours(h).map((node) => ({ node, cost: cost(w, node, day) }))
        .filter((e) => Number.isFinite(e.cost)),
    heuristic: (h) => distance(h, to),
    limit: 2000,
  })

/** What a walk costs, not counting where it starts. */
export let walkCost = (w: World, path: Hex[], day: number): number =>
  path.slice(1).reduce((sum, h) => sum + cost(w, h, day), 0)
