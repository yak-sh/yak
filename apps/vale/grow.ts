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
import { model, modelKey } from './props.ts'
import { inMemory, type Memo, type Memos, useMemos } from './memos.ts'
import type { Bundle } from './net.ts'
import { forgetWays } from './ways.ts'
import type { Comp } from '@yaks/graph'
import {
  chunkOf,
  forget,
  installBuildingDesigns,
  installThemeDesigns,
  roadsToLay,
  vale,
  waysNear,
} from './terrain.ts'
import { type Remote, remote } from '@yaks/threads/graph'
import { loadVocab } from '@yaks/vocab'
import {
  borrow,
  borrowMemos,
  fillMemos,
  packMemo,
  type Rows,
  SHARED,
  type Shared,
} from './kept.ts'
import { type Cache, cached } from './grow-cache.ts'
import { type Mark, marksOf } from './wayside.ts'
import type { Overlay } from '@yaks/voxel/above'
import { overhead } from './overhead.ts'
import ground from './ground-vocab.json' with { type: 'json' }

/** What the page asks of a worker: one chunk, grown at a voxel edge, with
 * its small things or without; or a chart of the square `size` metres on a
 * side from (x, z), a pixel every `m` metres; or a land's landmarks. */
export type Ask =
  | { voxel: number; ci: number; ck: number; small: boolean; fine?: boolean }
  | { chart: [number, number, number]; m: number; bare?: boolean }
  | { over: [number, number, number] }
  | { fog: [number, number, number]; visited: string[] }
  | { marks: string }
  | { template: [string, number, number, boolean, willow?: boolean] }

/** What a worker answers: the chunk or the chart asked for. */
export type Answer = {
  drawn?: Chunk
  px?: Uint8ClampedArray<ArrayBuffer>
  /** what stands on the square asked for, from overhead */
  over?: Overlay
  fog?: Uint8ClampedArray<ArrayBuffer>
  template?: Packed
  marks?: Mark[]
  /** what it had to work out that the page did not hold */
  made?: Rows
  warning?: string
}

// The page's graph, where what is already grown and worked out is kept. A
// worker keeps none of its own once no ask is waiting: it hands the page what
// it had to make with the next answer.
let page: Remote | null = null
let own = inMemory()
let made: { [W in Shared]: Memos[W] & { all: () => Comp[] } }
let noted = <W extends Shared>(word: W) => {
  type T = Parameters<Memos[W]['put']>[1]
  let memo = own[word] as Memo<T>
  let news = new Map<string, T>()
  return {
    ...memo,
    put: (key: string, value: T) => {
      news.set(key, value)
      return memo.put(key, value)
    },
    drop: (take?: (key: string) => boolean) => {
      memo.drop(take)
      for (let key of news.keys()) if (!take || take(key)) news.delete(key)
    },
    all: () => {
      let rows = packMemo(word, news as Map<string, never>)
      news.clear()
      return rows
    },
  }
}
made = {
  road: noted('road'),
  street: noted('street'),
  structures: noted('structures'),
  furnishings: noted('furnishings'),
  profile: noted('profile'),
} as unknown as typeof made
useMemos({ ...own, ...made })

let news = (): Rows =>
  Object.fromEntries(SHARED.map((word) => [word, made[word].all()]))

// How many times the page has changed the designs: what was borrowed before a
// change is of the designs before it.
let designs = 0
let waiting = 0
let lend = async (
  from: Cache,
  names: Partial<Record<Shared, string[]>>,
): Promise<void> => {
  let at = designs
  let rows = await borrowMemos(
    from,
    Object.fromEntries(
      SHARED.map((word) => [
        word,
        (names[word] ?? []).filter((key) => !own[word].get(key)),
      ]),
    ),
  )
  if (at == designs) fillMemos(own, rows)
}

// What the page holds that chunks (ci, ck) to (cj, cl) read, then the roads for
// laying out what it does not hold.
let lendWays = async (
  from: Cache,
  ...near: Parameters<typeof waysNear>
): Promise<void> => {
  await lend(from, waysNear(...near))
  await lend(from, { road: roadsToLay(...near) })
}

// Work that reads what the page holds first.
let borrowing = async <T>(work: () => Promise<T>): Promise<T> => {
  waiting++
  try {
    return await work()
  } finally {
    if (!--waiting) {
      for (let word of SHARED) made[word].drop()
      forgetWays()
    }
  }
}

let withCache = (from: Cache, work: (cache: Cache) => Promise<Reply<Answer>>) =>
  borrowing(async () => {
    let { value: [reply, transfer], warning } = await cached(from, work)
    return [{ ...reply, warning }, transfer] satisfies Reply<Answer>
  })

let draw = (
  a: Extract<Ask, { ci: number }>,
  held?: Chunk['patch'],
): Reply<Answer> => {
  let v = vale(a.voxel)
  if (held) adopt(v, held)
  let drawn = chunk(v, a.ci, a.ck, a.small, a.fine)
  forget(v)
  return [{ drawn, ...page && { made: news() } }, [
    ...buffers(drawn.solid),
    ...(drawn.roof ? buffers(drawn.roof) : []),
    ...(drawn.small ? buffers(drawn.small) : []),
  ]]
}

let drawLent = async (from: Cache, a: Extract<Ask, { ci: number }>) => {
  let v = vale(a.voxel), at = designs
  let [held] = await Promise.all([
    borrow(from, a.voxel, a.ci, a.ck),
    lendWays(from, v, a.ci, a.ck),
  ])
  // The models near enough to be spaced from the chunk's own.
  let looks = new Set<string>()
  for (let i = a.ci - 2; i <= a.ci + 2; i++) {
    for (let k = a.ck - 2; k <= a.ck + 2; k++) {
      for (let p of v.plant(i, k)) {
        looks.add(modelKey(p.kind, p.seed, p.turn, true, v.voxel))
      }
    }
  }
  await lend(from, { profile: [...looks] })
  return draw(a, at == designs ? held : undefined)
}

let paint = (a: Extract<Ask, { m: number }>): Reply<Answer> => {
  let px = chart(...a.chart, a.m, a.bare)
  forget(vale(a.m))
  return [{ px, ...page && { made: news() } }, [px.buffer]]
}

let paintLent = async (from: Cache, a: Extract<Ask, { m: number }>) => {
  let [x, z, size] = a.chart
  await lendWays(
    from,
    vale(a.m),
    chunkOf(x),
    chunkOf(z),
    chunkOf(x + size),
    chunkOf(z + size),
  )
  return paint(a)
}

let lookDown = (a: Extract<Ask, { over: unknown }>): Reply<Answer> => {
  let v = vale(1), over = overhead(v, a.over)
  forget(v)
  return [{ over, ...page && { made: news() } }, [over.px.buffer]]
}

let lookDownLent = async (from: Cache, a: Extract<Ask, { over: unknown }>) => {
  let [x, z, side] = a.over
  await lendWays(
    from,
    vale(1),
    chunkOf(x) - 1,
    chunkOf(z) - 1,
    chunkOf(x + side),
    chunkOf(z + side),
  )
  return lookDown(a)
}

answer<Ask, Answer>({
  set: {
    graph: (port: MessagePort) => page = remote(port, loadVocab([ground])),
    buildingDesigns: (rows: Bundle[]) => {
      designs++
      installBuildingDesigns(rows)
    },
    themes: (rows: Bundle[]) => {
      designs++
      installThemeDesigns(rows)
    },
  },
  work: (a) => {
    if ('template' in a) {
      let [kind, seed, turn, near, willow] = a.template
      let template = pack(model(kind, seed, turn, near, Infinity, willow))
      return [{ template }, buffers(template)]
    }
    if ('marks' in a) {
      let look = (): Reply<Answer> => {
        let v = vale(), marks = marksOf(v, a.marks)
        forget(v)
        return [{ marks, ...page && { made: news() } }, []]
      }
      return page ? withCache(page, () => Promise.resolve(look())) : look()
    }
    if ('chart' in a) {
      let from = page
      return from ? withCache(from, (cache) => paintLent(cache, a)) : paint(a)
    }
    if ('over' in a) {
      let from = page
      return from
        ? withCache(from, (cache) => lookDownLent(cache, a))
        : lookDown(a)
    }
    if ('fog' in a) {
      let fog = veil(a.fog, new Set(a.visited))
      return [{ fog }, [fog.buffer]]
    }
    let from = page
    return from ? withCache(from, (cache) => drawLent(cache, a)) : draw(a)
  },
})
