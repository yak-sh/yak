// The world grown for the page, off its thread, while the page keeps painting
// and talking to the store: every worker (grow.ts) grows and meshes the chunks
// the page asks for, one per core the page can spare, each ask going to the
// worker with the fewest waiting, and paints the map's chart when asked.
// If workers fail, gameplay can grow locally and reports the reason. Missing
// map ground always stays off the page thread.
import { chartPatch, chartRegions } from './chart.ts'
import { chartbook } from '@yaks/voxel/chartbook'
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
// The map's pixels depend on both sets of designs.
export let chartVersion = 0
let charts = chartbook<Uint8ClampedArray<ArrayBuffer>>(CHUNK)
export let groundCoverage = coverage()

// Keep what a worker worked out, unless a design changed since it was asked.
let keepMade = ({ made, warning }: Answer, version: number) => {
  if (warning !== undefined) reportError(new Error(`grow.ts: ${warning}`))
  if (made && version == chartVersion) fillMemos(memos, made)
}

let loadGround = (cell: Spot) => {
  let v = vale(), p = v.patches.get(...cell)
  if (p) groundCoverage.keep(cell, chartRegions(p))
  return p
    ? Promise.resolve(chartPatch(p, v.plant(...cell)))
    : charted(cell[0] * CHUNK, cell[1] * CHUNK, CHUNK, 1)
}

/** Fixed-detail pixels for a chunk, grown off-thread only when not kept. */
export let groundCharts = (cell: Spot) =>
  charts.keep(cell, () => loadGround(cell))

/** Completed explored charts are read synchronously inside the page cache. */
export let groundView = (box: Box, visible: (cell: Spot) => boolean) =>
  charts.read(box, visible, loadGround)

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
  chartVersion++
  charts.clear()
  groundCoverage.clear()
  let impact = installBuildingDesigns(rows)
  workers.set('buildingDesigns', rows)
  return impact
}

/** Keep the page and each growth worker on the store's region designs. */
export let useThemeRows = (rows: Bundle[]): Affects => {
  chartVersion++
  charts.clear()
  groundCoverage.clear()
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
        drawn.stood?.map(({ prop }) => prop) ?? [],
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
  let a = await workers.ask({ chart: [x, z, size], m })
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
