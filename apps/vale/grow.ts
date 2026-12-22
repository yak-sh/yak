// A worker that grows the world off the page's thread. Asked for a chunk, it
// grows that chunk's ground at the voxel edge asked and meshes it (chunks.ts),
// and sends the chunk back with its arrays handed over rather than copied,
// and the ground it grew. Asked for a chart, it paints the world's ground
// over a square (chart.ts). The page runs a few of these at once (grown.ts); a
// deploy compiles this file as an entry of its own, since the page script
// starts it.
import { chart } from './chart.ts'
import { veil } from './mapfog.ts'
import { type Chunk, chunk } from './chunks.ts'
import { buffers, pack, type Packed } from '@yaks/voxel/mesh'
import type { Bundle } from './net.ts'
import { model } from './props.ts'
import {
  adopt,
  forget,
  installBuildingDesigns,
  installThemeDesigns,
  vale,
} from './terrain.ts'
import { type Remote, remote } from '@yaks/threads/graph'
import { loadVocab } from '@yaks/vocab'
import { borrow } from './kept.ts'
import ground from './ground-vocab.json' with { type: 'json' }

/** What the page asks of a worker: one chunk, grown at a voxel edge, with
 * its small things or without; or a chart of the square `size` metres on a
 * side from (x, z), a pixel every `m` metres. Each ask is numbered (`n`), and
 * its answer names it. */
export type Ask =
  | { voxel: number; ci: number; ck: number; small: boolean }
  | { chart: [number, number, number]; m: number }
  | { fog: [number, number, number]; visited: string[] }
  | { template: [string, number, number, boolean] }

type Init =
  | { graph: MessagePort }
  | { buildingDesigns: Bundle[] }
  | { themes: Bundle[] }

/** What a worker answers: the number of the ask, and the chunk or the chart
 * it asked for. */
export type Answer = {
  n: number
  drawn?: Chunk
  px?: Uint8ClampedArray<ArrayBuffer>
  fog?: Uint8ClampedArray<ArrayBuffer>
  template?: Packed
}

// The page's graph, where the ground already grown is kept. A worker keeps
// none of its own past the ask it grew it for.
let page: Remote | null = null

let draw = (
  a: Extract<Ask, { ci: number }> & { n: number },
  held?: Chunk['patch'],
) => {
  let v = vale(a.voxel)
  if (held) adopt(v, held)
  let drawn = chunk(v, a.ci, a.ck, a.small)
  forget(v)
  let handed = [
    ...buffers(drawn.solid),
    ...(drawn.roof ? buffers(drawn.roof) : []),
    ...(drawn.small ? buffers(drawn.small) : []),
    ...(drawn.nature ? buffers(drawn.nature) : []),
  ]
  let answer: Answer = { n: a.n, drawn }
  postMessage(answer, { transfer: handed })
}

addEventListener('message', (e: MessageEvent<Init | (Ask & { n: number })>) => {
  let a = e.data
  if ('graph' in a) {
    page = remote(a.graph, loadVocab([ground]))
    return
  }
  if ('buildingDesigns' in a) {
    installBuildingDesigns(a.buildingDesigns)
    return
  }
  if ('themes' in a) {
    installThemeDesigns(a.themes)
    return
  }
  if ('template' in a) {
    let template = pack(model(...a.template))
    let answer: Answer = { n: a.n, template }
    return postMessage(answer, { transfer: buffers(template) })
  }
  if ('chart' in a) {
    let px = chart(...a.chart, a.m)
    forget(vale(a.m))
    let answer: Answer = { n: a.n, px }
    return postMessage(answer, { transfer: [px.buffer] })
  }
  if ('fog' in a) {
    let fog = veil(a.fog, new Set(a.visited))
    let answer: Answer = { n: a.n, fog }
    return postMessage(answer, { transfer: [fog.buffer] })
  }
  if (!page) return draw(a)
  // A throw here reaches the page as the worker's error, as a sync one does.
  borrow(page, a.voxel, a.ci, a.ck).then((held) => draw(a, held))
    .catch(reportError)
})
