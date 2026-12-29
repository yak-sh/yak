// Which chunks the page draws, and how finely. Every chunk whose nearest
// point lies within sight of where the page looks is drawn, finer the nearer:
// a voxel's step is a few pixels wherever it is drawn, so the ground near the
// focus shows fine detail and the hills at the edge of the fog coarser
// detail. Chunks further off than sight are let go. Plain numbers, so the page
// asks it every frame.

/** How near a chunk's nearest point must be, in metres, to be drawn at each
 * detail: the finest within the first ring, the next within the second, and
 * the coarsest out to the edge of sight. */
export let RINGS = [40, 72]
/** How much coarser each detail's voxels are than the finest's. */
export let COARSER = [1, 2, 4]
// How far past a ring's line a chunk keeps the detail it is drawn at, and
// past sight how far it stays drawn, in metres, so a chunk on the line does
// not flicker between two.
let SLACK = 6

/** A chunk to draw, `ci` across and `ck` down, at a detail (0 the finest),
 * and how far its nearest point is, in metres. */
export type Want = { ci: number; ck: number; lod: number; d: number }

// How far (x, z) is from the nearest point of chunk (ci, ck).
let gap = (chunkSize: number, x: number, z: number, ci: number, ck: number) => {
  let dx = Math.max(ci * chunkSize - x, 0, x - (ci + 1) * chunkSize)
  let dz = Math.max(ck * chunkSize - z, 0, z - (ck + 1) * chunkSize)
  return Math.sqrt(dx * dx + dz * dz)
}

// Whether a chunk's index is within a world `per` chunks across.
let within = (c: number, per: number) => per == Infinity || (c >= 0 && c < per)

// The detail a chunk this far off is drawn at, given the one it has: kept
// while it is within SLACK of its own ring.
let detail = (d: number, has?: number, rings = RINGS) => {
  if (has != null) {
    let inner = rings[has - 1] ?? -Infinity, outer = rings[has] ?? Infinity
    if (d >= inner - SLACK && d < outer + SLACK) return has
  }
  let i = rings.findIndex((r) => d < r)
  return i < 0 ? rings.length : i
}

/**
 * Every chunk of `chunkSize` metres to draw from (x, z), nearest first: each one within `sight`
 * metres, at its detail, and each drawn one still within `sight` and SLACK,
 * at the detail it has unless it strayed past its ring. `has` says what a
 * chunk is drawn at now; `per`, when the world has edges, keeps to chunks 0
 * to `per` − 1 each way; `rings` draws its own distances in place of `RINGS`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let of = (w: Want[], ci: number, ck: number) =>
 *   w.find((c) => c.ci == ci && c.ck == ck)?.lod
 * // Standing in chunk (0, 0) of 32 m chunks: it is drawn finest, a chunk
 * // 48 m off coarser, one 80 m off coarser again, and one past sight not at
 * // all.
 * let w = wanted(32, 16, 16, 110, () => undefined)
 * assertEquals([of(w, 0, 0), of(w, 2, 0), of(w, 3, 0), of(w, 4, 0)], [0, 1, 2, undefined])
 * assertEquals(w[0], { ci: 0, ck: 0, lod: 0, d: 0 })
 * // A world with edges draws nothing past them.
 * assertEquals(wanted(32, 16, 16, 110, () => undefined, 4).every((c) => c.ci >= 0 && c.ci < 4), true)
 * ```
 */
export let wanted = (
  chunkSize: number,
  x: number,
  z: number,
  sight: number,
  has: (ci: number, ck: number) => number | undefined,
  per = Infinity,
  rings: number[] = RINGS,
): Want[] => {
  let r = Math.ceil((sight + SLACK) / chunkSize)
  let fi = Math.floor(x / chunkSize), fk = Math.floor(z / chunkSize)
  let out: Want[] = []
  for (let ck = fk - r; ck <= fk + r; ck++) {
    for (let ci = fi - r; ci <= fi + r; ci++) {
      if (!within(ci, per) || !within(ck, per)) continue
      let d = gap(chunkSize, x, z, ci, ck), now = has(ci, ck)
      if (d < sight || (now != null && d < sight + SLACK)) {
        out.push({ ci, ck, lod: detail(d, now, rings), d })
      }
    }
  }
  return out.sort((a, b) => a.d - b.d)
}

/** A chunk made and being readied to draw. `show` swaps it in for what was
 * drawn there, `same` saying that was made from the same designs; `release`
 * follows, shown or not. */
export type Next<D> = {
  ready: Promise<unknown>
  show: (was: D | undefined, same: boolean) => D
  release: () => void
}

export type Streaming<C, D> = {
  /** a chunk's side, in metres */
  size: number
  /** how many chunks are made at once */
  capacity: number
  /** how near the focus, in metres, `near` waits for every chunk */
  first: number
  /** where the page looks from, and how far it sees */
  view: () => [x: number, z: number, sight: number]
  /** how near each detail is drawn, `RINGS` unless given: nearer rings hold
   * less, for a phone */
  rings?: number[]
  /** make chunk (ci, ck) at a detail, off the page's thread */
  make: (ci: number, ck: number, lod: number) => Promise<C>
  prepare: (made: C, want: { ci: number; ck: number; lod: number }) => Next<D>
  /** let go of a drawn chunk left behind */
  drop: (drawn: D) => void
  report?: (error: unknown) => void
}

export type Streamer<D> = {
  /** ask for the chunks wanted from the view, and drop those left behind */
  tick: () => void
  /** once every chunk within `first` is drawn, at any detail */
  near: () => Promise<void>
  /** make again the chunks `stale` picks, or every one; each stays drawn until
   * its replacement is ready */
  refresh: (stale?: (ci: number, ck: number, drawn?: D) => boolean) => void
  drawn: () => IterableIterator<D>
  /** how many chunks within sight are not yet drawn as finely as wanted */
  pending: number
  /** how many chunks are drawn at each detail */
  chunks: number[]
  dispose: () => void
}

/** Keep the chunks within sight drawn: made nearest first, coarse until the
 * ground is covered and then as fine as wanted.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let s = streamer({
 *   size: 16,
 *   capacity: 4,
 *   first: 8,
 *   view: () => [8, 8, 8],
 *   make: (ci, ck, lod) => Promise.resolve({ ci, ck, lod }),
 *   prepare: (made) => ({
 *     ready: Promise.resolve(),
 *     show: () => made,
 *     release: () => {},
 *   }),
 *   drop: () => {},
 * })
 * await s.near()
 * assertEquals([...s.drawn()].some((c) => c.ci == 0 && c.ck == 0), true)
 * s.dispose()
 * assertEquals([...s.drawn()], [])
 * ```
 */
export let streamer = <C, D>(
  {
    size,
    capacity,
    first,
    view,
    rings,
    make,
    prepare,
    drop,
    report = reportError,
  }: Streaming<C, D>,
): Streamer<D> => {
  type Held = { lod: number; rev: number; value: D }
  let drawn = new Map<string, Held>()
  let asked = new Map<string, number>()
  let revision = 0
  let base = 0
  let generations = new Map<string, number>()
  let current = (k: string) => generations.get(k) ?? base
  let wants = new Map<string, Want>()
  let waiting: (() => void)[] = []
  let gone = false
  let key = (ci: number, ck: number) => `${ci} ${ck}`

  let leave = (k: string) => {
    let d = drawn.get(k)
    if (!d) return
    drawn.delete(k)
    drop(d.value)
  }
  let put = async (
    made: C,
    { ci, ck }: Want,
    lod: number,
    rev: number,
  ) => {
    let k = key(ci, ck)
    let next = prepare(made, { ci, ck, lod })
    try {
      await next.ready
      if (
        gone || rev != current(k) || !wants.has(k) ||
        (drawn.has(k) && wants.get(k)?.lod != lod)
      ) return
      let was = drawn.get(k)
      let value = next.show(was?.value, was?.rev == rev)
      drawn.set(k, { lod, rev, value })
    } finally {
      next.release()
    }
  }
  // Every chunk wanted near the focus is drawn, at any detail.
  let close = () =>
    [...wants].every(([k, c]) =>
      c.d >= first || drawn.get(k)?.rev == current(k)
    )
  let settle = () => {
    if (!waiting.length || !close()) return
    for (let done of waiting.splice(0)) done()
  }
  let tick = () => {
    if (gone) return
    let [x, z, sight] = view()
    let list = wanted(
      size,
      x,
      z,
      sight,
      (ci, ck) => drawn.get(key(ci, ck))?.lod,
      undefined,
      rings,
    )
    wants = new Map(list.map((c) => [key(c.ci, c.ck), c]))
    for (let k of drawn.keys()) if (!wants.has(k)) leave(k)
    // A departed chunk keeps its generation only while an old ask can still
    // answer. Replacements stay wanted, including while their mesh is old.
    for (let k of generations.keys()) {
      if (!wants.has(k) && !asked.has(k)) generations.delete(k)
    }
    let missing = list.filter(({ ci, ck }) => !drawn.has(key(ci, ck)))
    let replace = list.filter(({ ci, ck, lod }) => {
      let d = drawn.get(key(ci, ck))
      return d && (d.lod != lod || d.rev != current(key(ci, ck)))
    })
    s.pending = missing.length + replace.length
    let detailing = [...asked.keys()].filter((k) => drawn.has(k)).length
    // Cover the ground round the focus first, and keep one worker available
    // for new ground while nearby detail catches up. An undrawn chunk keeps
    // its coarsest mesh until its wanted detail is ready.
    let near = (c: Want) => c.d < first
    let order = [
      ...missing.filter(near),
      ...replace.filter(near),
      ...missing.filter((c) => !near(c)),
      ...replace.filter((c) => !near(c)),
    ]
    for (let want of order) {
      let k = key(want.ci, want.ck)
      let covered = drawn.has(k)
      let lod = covered ? want.lod : COARSER.length - 1
      if (asked.has(k) || asked.size >= capacity) continue
      if (covered && detailing >= Math.max(1, capacity - 1)) continue
      let rev = current(k)
      asked.set(k, rev)
      if (covered) detailing++
      make(want.ci, want.ck, lod).then(async (made) => {
        if (!gone && rev == current(k) && wants.has(k)) {
          await put(made, want, lod, rev)
        }
        if (asked.get(k) == rev) asked.delete(k)
        tick()
      }).catch((e) => {
        if (asked.get(k) == rev) asked.delete(k)
        report(e)
      })
    }
    s.chunks = COARSER.map(() => 0)
    for (let d of drawn.values()) s.chunks[d.lod]++
    settle()
  }
  let s: Streamer<D> = {
    tick,
    near: () =>
      new Promise((done) => {
        waiting.push(done)
        tick()
      }),
    refresh: (stale) => {
      if (gone) return
      revision++
      if (stale) {
        for (let k of new Set([...drawn.keys(), ...asked.keys()])) {
          let [ci, ck] = k.split(' ').map(Number)
          if (stale(ci, ck, drawn.get(k)?.value)) generations.set(k, revision)
        }
      } else {
        base = revision
        generations.clear()
      }
      tick()
    },
    drawn: function* () {
      for (let d of drawn.values()) yield d.value
    },
    pending: 0,
    chunks: COARSER.map(() => 0),
    dispose: () => {
      if (gone) return
      gone = true
      for (let k of drawn.keys()) leave(k)
    },
  }
  return s
}
