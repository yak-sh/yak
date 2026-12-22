// A worker that grows the world off the page's thread. Asked for a chunk, it
// grows that chunk's ground at the voxel edge asked and meshes it (chunks.ts),
// and sends the chunk back with its arrays handed over rather than copied,
// and the ground it grew. Asked for a chart, it paints the world's ground
// over a square (chart.ts). The page runs a few of these at once (grown.ts); a
// deploy compiles this file as an entry of its own, since the page script
// starts it.
import { adopt } from '@yaks/voxel/ground'
import { chart } from './chart.ts'
import { veil } from './mapfog.ts'
import { type Chunk, chunk } from './chunks.ts'
import { buffers, pack, type Packed } from '@yaks/voxel/mesh'
import { answer, type Reply } from '@yaks/voxel/pool'
import { model } from './props.ts'
import {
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
 * side from (x, z), a pixel every `m` metres. */
export type Ask =
  | { voxel: number; ci: number; ck: number; small: boolean }
  | { chart: [number, number, number]; m: number }
  | { fog: [number, number, number]; visited: string[] }
  | { template: [string, number, number, boolean] }

/** What a worker answers: the chunk or the chart asked for. */
export type Answer = {
  drawn?: Chunk
  px?: Uint8ClampedArray<ArrayBuffer>
  fog?: Uint8ClampedArray<ArrayBuffer>
  template?: Packed
}

// The page's graph, where the ground already grown is kept. A worker keeps
// none of its own past the ask it grew it for.
let page: Remote | null = null

let draw = (
  a: Extract<Ask, { ci: number }>,
  held?: Chunk['patch'],
): Reply<Answer> => {
  let v = vale(a.voxel)
  if (held) adopt(v, held)
  let drawn = chunk(v, a.ci, a.ck, a.small)
  forget(v)
  return [{ drawn }, [
    ...buffers(drawn.solid),
    ...(drawn.roof ? buffers(drawn.roof) : []),
    ...(drawn.small ? buffers(drawn.small) : []),
    ...(drawn.nature ? buffers(drawn.nature) : []),
  ]]
}

answer<Ask, Answer>({
  set: {
    graph: (port: MessagePort) => page = remote(port, loadVocab([ground])),
    buildingDesigns: installBuildingDesigns,
    themes: installThemeDesigns,
  },
  work: (a) => {
    if ('template' in a) {
      let template = pack(model(...a.template))
      return [{ template }, buffers(template)]
    }
    if ('chart' in a) {
      let px = chart(...a.chart, a.m)
      forget(vale(a.m))
      return [{ px }, [px.buffer]]
    }
    if ('fog' in a) {
      let fog = veil(a.fog, new Set(a.visited))
      return [{ fog }, [fog.buffer]]
    }
    if (!page) return draw(a)
    return borrow(page, a.voxel, a.ci, a.ck).then((held) => draw(a, held))
  },
})
