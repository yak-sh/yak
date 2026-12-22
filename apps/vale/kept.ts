// The ground grown and what stands in it, as rows of a graph this page alone
// holds (ground-vocab.json): the shelves terrain.ts keeps them on (`keepIn`).
// A row's eid is derived from its chunk, so a worker given the page's graph
// reads the ground the page holds (`borrow`) and keeps none of its own.
import { chunkKey, type Patch, type Shelf } from '@yaks/voxel/ground'
import type { Client } from '@yaks/client'
import type { Access, Comp, Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { type Built, line } from '@yaks/query'
import { PATCHES, PLANTED, type Prop, type Shelves } from './terrain.ts'

let groundEid = (voxel: number, ci: number, ck: number): Eid =>
  derivedEid(`ground|${voxel}|${ci}|${ck}`)

type Grid = Int16Array | Float32Array | Uint8Array
let bytes = (a: Grid) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
let shorts = (b: Uint8Array) =>
  new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2)

let packed = (p: Patch): Comp => {
  let layers = new Uint8Array(p.layers.length * p.n * p.n * 2)
  p.layers.forEach((l, i) => layers.set(bytes(l), i * l.byteLength))
  return {
    voxel: p.voxel,
    ci: p.ci,
    ck: p.ck,
    n: p.n,
    layers,
    span: p.span ? bytes(p.span) : null,
    top: bytes(p.top),
    hue: bytes(p.hue),
    region: bytes(p.region),
    other: bytes(p.other),
    share: bytes(p.share),
    regions: p.regions,
  }
}

// The patch a row holds: views of its bytes, never a copy.
let patch = (g: Comp): Patch => {
  let {
    voxel,
    ci,
    ck,
    n,
    layers,
    span,
    top,
    hue,
    region,
    other,
    share,
    regions,
  } = g as Omit<Patch, 'layers' | 'span' | 'hue'> & {
    layers: Uint8Array
    span?: Uint8Array
    hue: Uint8Array
  }
  let size = n * n * 2
  return {
    ci,
    ck,
    voxel,
    n,
    layers: Array.from(
      { length: layers.byteLength / size },
      (_, i) => shorts(layers.subarray(i * size, (i + 1) * size)),
    ),
    ...span && { span: shorts(span) },
    top,
    hue: new Float32Array(hue.buffer, hue.byteOffset, hue.byteLength / 4),
    region,
    other,
    share,
    regions,
  }
}

// One shelf of rows wearing `word`, those `mine` matches, at most `most`.
let rows = <T>(
  page: Client,
  word: 'ground' | 'planted',
  mine: Built,
  older: (than: number) => Built,
  most: number,
  eid: (ci: number, ck: number) => Eid,
  pack: (ci: number, ck: number, value: T) => Comp,
  open: (held: Comp) => T,
): Shelf<T> => {
  // Deriving an eid costs a hash, and the walker asks for its chunk's ground
  // several times a frame.
  let eids = new Map<number, Eid>()
  let at = (ci: number, ck: number) => {
    let key = chunkKey(ci, ck), id = eids.get(key)
    if (!id) eids.set(key, id = eid(ci, ck))
    return id
  }
  // One value per stored component, so what is keyed on it (a column's
  // layers, a prop's building) holds while the row does.
  let opened = new WeakMap<Comp, T>()
  let held = (id: Eid) => page.peek(id)?.[word] as Comp | undefined
  let view = (comp: Comp): T => {
    let value = opened.get(comp)
    if (value === undefined) opened.set(comp, value = open(comp))
    return value
  }
  let found = (query: Built) =>
    (page.graph.rows(query) as { eid: Eid }[]).map((r) => r.eid)
  let write = (ids: Eid[], comp: Comp | null) => {
    let done = page.mutate(
      ids.map((id) => ({ entity: { eid: id }, [word]: comp })),
    )
    if (done instanceof Promise) void done.catch(reportError)
  }
  let seq = 0
  return {
    get: (ci, ck) => {
      let comp = held(at(ci, ck))
      return comp && view(comp)
    },
    put: (ci, ck, value) => {
      let id = at(ci, ck)
      write([id], { ...pack(ci, ck, value), seq: ++seq })
      // `seq` only climbs, so no more than `most` rows can be newer than this.
      let over = found(older(seq - most + 1))
      if (over.length) write(over, null)
      // A write made inside another one lands after it.
      let comp = held(id)
      return comp ? view(comp) : value
    },
    drop: (take) => {
      let gone = found(mine).filter((id) => {
        let comp = held(id)!
        return take(comp.ci as number, comp.ck as number, view(comp))
      })
      if (gone.length) write(gone, null)
    },
  }
}

/** Shelves that are rows of the page's graph, holding at most `most` chunks
 * of ground at each voxel size and of what stands in them. */
export let shelves = (
  page: Client,
  most = { ground: PATCHES, planted: PLANTED },
): Shelves => ({
  ground: (voxel) =>
    rows<Patch>(
      page,
      'ground',
      line`.ground.voxel=${voxel}`,
      (seq) => line`.ground.voxel=${voxel}&.ground.seq<${seq}`,
      most.ground,
      (ci, ck) => groundEid(voxel, ci, ck),
      (_ci, _ck, p) => packed(p),
      patch,
    ),
  planted: rows<Prop[]>(
    page,
    'planted',
    line`.planted`,
    (seq) => line`.planted.seq<${seq}`,
    most.planted,
    (ci, ck) => derivedEid(`planted|${ci}|${ck}`),
    (ci, ck, props) => ({ ci, ck, props }),
    (comp) => comp.props as Prop[],
  ),
})

/** A chunk's ground as the page's graph holds it, for a thread given that
 * graph (@yaks/threads `serve`); undefined when the page holds none. */
export let borrow = async (
  page: Pick<Access, 'get'>,
  voxel: number,
  ci: number,
  ck: number,
): Promise<Patch | undefined> => {
  let [row] = await page.get([groundEid(voxel, ci, ck)])
  let held = row?.ground as Comp | undefined
  return held && patch(held)
}
