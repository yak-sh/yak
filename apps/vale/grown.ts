// The world grown for the page, off its thread, while the page keeps painting
// and talking to the store: every worker (grow.ts) grows and meshes the chunks
// the page asks for, one per core the page can spare, each ask going to the
// worker with the fewest waiting, and paints the map's chart when asked.
// If workers fail, gameplay can grow locally and reports the reason. Missing
// map ground always stays off the page thread.
import { gated } from '@yaks/fp'
import { chartPatch, chartRegions } from './chart.ts'
import { overlay } from '@yaks/voxel/above'
import { cellsOf, chartbook } from '@yaks/voxel/chartbook'
import { coverage } from './chartcover.ts'
import type { Spot } from './levels.ts'
import type { Box } from './mapview.ts'
import { veil } from './mapfog.ts'
import { type Chunk, chunk } from './chunks.ts'
import type { Answer, Ask } from './grow.ts'
import { pack, type Packed } from '@yaks/voxel/mesh'
import { fillMemos } from './kept.ts'
import { memos } from './memos.ts'
import type { Bundle } from './net.ts'
import type { Access } from '@yaks/graph'
import { serve } from '@yaks/threads/graph'
import { pool, spare } from '@yaks/voxel/pool'
import { model } from './props.ts'
import {
  type Affects,
  CHUNK,
  installBuildingDesigns,
  installThemeDesigns,
  vale,
} from './terrain.ts'
import type { Mark } from './wayside.ts'

// How many workers mesh at once.
export let capacity = globalThis.matchMedia?.('(pointer: coarse)').matches
  ? 1
  : spare()

let graph: Access | null = null
// The workers, started with the first ask, each given the page's graph.
let workers = pool<Ask, Answer>(
  () => new Worker(new URL('./grow.ts', import.meta.url), { type: 'module' }),
  {
    name: 'grow.ts',
    size: capacity,
    // A chunk can borrow ground and memos in three waves, then mesh.
    timeout: 120_000,
    join: (send) => {
      if (!graph) return
      let { port1, port2 } = new MessageChannel()
      let link = serve(port1, graph)
      let close = () => {
        link.close()
        port1.close()
      }
      try {
        send('graph', port2, [port2])
      } catch (error) {
        close()
        port2.close()
        throw error
      }
      return close
    },
  },
)
// A wide map wants thousands of chunks. Two asks a worker keep each busy, while
// the ground a hero walks toward goes in between, and what the workers borrow
// from the page stays within what their link holds (@yaks/sync `maxPending`).
let charting = gated(2 * capacity)

// The map's pixels depend on both sets of designs.
export let chartVersion = 0
let charts = chartbook<Uint8ClampedArray<ArrayBuffer>>(CHUNK)
export let groundCoverage = coverage()

// Willow Row's chart lays what stands there over the bare ground, as the world
// draws it (overhead.ts). Only an open map asks for that, a tile at a time, so
// the ground a hero walks toward never waits behind a wide view. `dressed`
// names the chunks done; each keeps one picture, the finished one.
let TILE = 4 * CHUNK
let dressed = new Set<string>()
let fineChart = false

/** Chart in Willow Row's look, or the plain one: call before the first ask. */
export let chartFine = (fine: boolean): void => {
  fineChart = fine
}

let forgetCharts = () => {
  chartVersion++
  charts.clear()
  dressed.clear()
  groundCoverage.clear()
}

// Keep what a worker worked out, unless a design changed since it was asked.
let keepMade = ({ made, warning }: Answer, version: number) => {
  if (warning !== undefined) reportError(new Error(`grow.ts: ${warning}`))
  if (made && version == chartVersion) fillMemos(memos, made)
}

let loadGround = (cell: Spot) => {
  let v = vale(), p = v.patches.get(...cell)
  if (p) groundCoverage.keep(cell, chartRegions(p))
  return p
    ? Promise.resolve(chartPatch(p, fineChart ? [] : v.plant(...cell)))
    : charted(cell[0] * CHUNK, cell[1] * CHUNK, CHUNK, 1)
}

/** Fixed-detail pixels for a chunk, grown off-thread only when not kept. */
export let groundCharts = (cell: Spot) =>
  charts.keep(cell, () => loadGround(cell))

/** Completed explored charts are read synchronously inside the page cache. */
export let groundView = (box: Box, visible: (cell: Spot) => boolean) =>
  charts.read(box, visible, loadGround)

/** Lay what stands in a view over its ground, nearest its middle first, while
 * the view is still `wanted`; `more` hears of each tile laid. */
export let dressView = async (
  box: Box,
  visible: (cell: Spot) => boolean,
  wanted: () => boolean,
  more: () => void,
): Promise<void> => {
  if (!fineChart) return
  let version = chartVersion
  let off = ([ci, ck]: Spot) =>
    Math.hypot(
      (ci + 0.5) * TILE - box[0] - box[2] / 2,
      (ck + 0.5) * TILE - box[1] - box[2] / 2,
    )
  let tiles = cellsOf(box, TILE).sort((a, b) => off(a) - off(b))
  for (let [ti, tk] of tiles) {
    let over: Box = [ti * TILE, tk * TILE, TILE]
    let left = cellsOf(over, CHUNK).filter((cell) =>
      !dressed.has(cell.join()) && visible(cell)
    )
    if (!left.length) continue
    if (!wanted() || version != chartVersion) return
    let [a, ...grounds] = await Promise.all([
      charting(() => workers.ask({ over })),
      ...left.map(groundCharts),
    ])
    if (version != chartVersion) return
    keepMade(a, version)
    if (!a.over) throw new Error('grow.ts: an overhead reply has no picture')
    for (let [i, cell] of left.entries()) {
      // Another view may have laid it while this one waited.
      if (dressed.has(cell.join())) continue
      dressed.add(cell.join())
      let px = grounds[i].slice()
      overlay(px, [cell[0] * CHUNK, cell[1] * CHUNK, CHUNK], a.over)
      charts.put(cell, px)
    }
    more()
  }
}

/** Let the workers read the page's graph, where the grown ground is kept:
 * call before the first ask. */
export let useGraph = (next: Access): void => {
  graph = next
}

/** Give each world Worker the same building plans the page is using. */
export let useBuildingDesigns = (rows: Bundle[]): {
  affects: Affects
  kinds: Set<string>
} => {
  forgetCharts()
  let impact = installBuildingDesigns(rows)
  workers.set('buildingDesigns', rows)
  return impact
}

/** Keep the page and each growth worker on the store's region designs. */
export let useThemeRows = (rows: Bundle[]): Affects => {
  forgetCharts()
  let affects = installThemeDesigns(rows)
  workers.set('themes', rows)
  return affects
}

/** Chunk (ci, ck) of the world grown at voxel edge `voxel`, meshed, with its
 * small things when `small` asks for them. */
export let meshed = async (
  voxel: number,
  ci: number,
  ck: number,
  small: boolean,
  fine = false,
): Promise<Chunk> => {
  let version = chartVersion
  let drawn: Chunk
  try {
    let a = await workers.ask({ voxel, ci, ck, small, fine })
    keepMade(a, version)
    drawn = a.drawn ?? chunk(vale(voxel), ci, ck, small, fine)
  } catch {
    // The pool reports worker failures.
    drawn = chunk(vale(voxel), ci, ck, small, fine)
  }
  if (version == chartVersion) {
    charts.keep([ci, ck], () => {
      groundCoverage.keep([ci, ck], chartRegions(drawn.patch))
      return chartPatch(
        drawn.patch,
        fineChart ? [] : drawn.stood?.map(({ prop }) => prop) ?? [],
      )
    }).catch(reportError)
  }
  return drawn
}

/** A land's landmarks (wayside.ts), worked out off the page. */
export let marked = async (land: string): Promise<Mark[]> => {
  let version = chartVersion
  let a = await workers.ask({ marks: land })
  keepMade(a, version)
  return a.marks ?? []
}

/** A model meshed off the page, sent once for each visible shape. */
export let template = async (
  kind: string,
  seed: number,
  turn: number,
  near: boolean,
  willow = false,
): Promise<Packed> => {
  try {
    let a = await workers.ask({ template: [kind, seed, turn, near, willow] })
    return a.template ?? pack(model(kind, seed, turn, near, Infinity, willow))
  } catch {
    return pack(model(kind, seed, turn, near, Infinity, willow))
  }
}

/** The world's chart over the square `size` metres on a side from (x, z), a
 * pixel every `m` metres (chart.ts). */
export let charted = async (
  x: number,
  z: number,
  size: number,
  m: number,
): Promise<Uint8ClampedArray<ArrayBuffer>> => {
  let version = chartVersion
  let a = await charting(() =>
    workers.ask({ chart: [x, z, size], m, bare: fineChart })
  )
  keepMade(a, version)
  if (!a.px) throw new Error('grow.ts: a chart reply has no pixels')
  return a.px
}

/** The irregular region veil, sampled by the world's worker. */
export let fogged = async (
  box: [number, number, number],
  visited: ReadonlySet<string>,
): Promise<Uint8ClampedArray<ArrayBuffer>> => {
  try {
    let a = await workers.ask({ fog: box, visited: [...visited] })
    return a.fog ?? veil(box, visited)
  } catch {
    return veil(box, visited)
  }
}
