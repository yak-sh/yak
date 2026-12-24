// What the world grows and works out, as rows of a graph this page alone holds
// (ground-vocab.json): the shelves and memos terrain.ts keeps it on
// (`keepIn`). A row's eid is derived from what it is of, so a worker given the
// page's graph reads what the page holds (`borrow`, `borrowMemos`) and keeps
// none of its own.
import { chunkKey, type Patch, type Shelf } from '@yaks/voxel/ground'
import { courseOf } from '@yaks/game'
import { type Client, client } from '@yaks/client'
import type { Access, Comp, Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { type Built, line } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import groundWords from './ground-vocab.json' with { type: 'json' }
import { type Memo, type Memos, MOST } from './memos.ts'
import { streetOf } from './streets.ts'
import {
  PATCHES,
  PLANTED,
  type Prop,
  type Shelves,
  type Wall,
  WALLS,
} from './terrain.ts'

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

type Word = 'ground' | 'walls' | 'planted' | keyof Memos

// Deriving an eid costs a hash, and the walker asks for its chunk's ground
// several times a frame.
let naming = <K>(derive: (key: K) => Eid) => {
  let eids = new Map<K, Eid>()
  return (key: K): Eid => {
    let id = eids.get(key)
    if (!id) {
      if (eids.size >= 10_000) eids.clear()
      eids.set(key, id = derive(key))
    }
    return id
  }
}

// The rows wearing `word` that `mine` matches, at most `most`.
let table = <T>(
  page: Client,
  word: Word,
  mine: Built,
  older: (than: number) => Built,
  most: number,
  open: (held: Comp) => T,
) => {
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
  let write = (rows: [Eid, Comp | null][]) => {
    let done = page.mutate(
      rows.map(([eid, comp]) => ({ entity: { eid }, [word]: comp })),
    )
    if (done instanceof Promise) void done.catch(reportError)
  }
  let seq = 0
  let get = (id: Eid): T | undefined => {
    let comp = held(id)
    return comp && view(comp)
  }
  return {
    get,
    put: (rows: [Eid, Comp][]) => {
      if (!rows.length) return
      write(rows.map(([id, comp]) => [id, { ...comp, seq: ++seq }]))
      // `seq` only climbs, so no more than `most` rows can be newer than this.
      let over = seq > most ? found(older(seq - most + 1)) : []
      if (over.length) write(over.map((id) => [id, null]))
    },
    drop: (take: (comp: Comp, value: () => T) => boolean) => {
      let gone = found(mine).filter((id) => {
        let comp = held(id)!
        return take(comp, () => view(comp))
      })
      if (gone.length) write(gone.map((id) => [id, null]))
    },
  }
}

let shelfOf = <T>(
  rows: ReturnType<typeof table<T>>,
  eid: (ci: number, ck: number) => Eid,
  pack: (ci: number, ck: number, value: T) => Comp,
): Shelf<T> => {
  let eids = new Map<number, Eid>()
  let at = (ci: number, ck: number) => {
    let key = chunkKey(ci, ck), id = eids.get(key)
    if (!id) eids.set(key, id = eid(ci, ck))
    return id
  }
  return {
    get: (ci, ck) => rows.get(at(ci, ck)),
    put: (ci, ck, value) => {
      let id = at(ci, ck)
      rows.put([[id, pack(ci, ck, value)]])
      // A write made inside another one lands after it.
      return rows.get(id) ?? value
    },
    drop: (take) =>
      rows.drop((comp, value) =>
        take(comp.ci as number, comp.ck as number, value())
      ),
  }
}

// How each memo's value is a row, and the key a row was kept by.
type Form<T> = {
  key: (comp: Comp) => string
  pack: (value: T, key: string) => Comp
  open: (comp: Comp) => T
}
let doubles = (b: unknown) => {
  let { buffer, byteOffset, byteLength } = b as Uint8Array
  return new Float64Array(buffer, byteOffset, byteLength / 8)
}
let raw = (a: Float64Array | Int32Array) =>
  new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
// A key's part before its last slash, and after it.
let halves = (key: string): [string, string] => {
  let i = key.lastIndexOf('/')
  return [key.slice(0, i), key.slice(i + 1)]
}

let FORMS: { [W in keyof Memos]: Form<Kept<W>> } = {
  road: {
    key: (c) => `${c.from}/${c.to}`,
    pack: ({ from, to, c, bed, river, signs }) => ({
      from,
      to,
      xs: raw(c.xs),
      zs: raw(c.zs),
      bed: raw(bed),
      river: raw(river),
      signs,
    }),
    open: ({ from, to, xs, zs, bed, river, signs }) => ({
      from: from as string,
      to: to as string,
      c: courseOf(doubles(xs), doubles(zs)),
      bed: doubles(bed),
      river: doubles(river),
      signs: signs as Kept<'road'>['signs'],
    }),
  },
  street: {
    key: (c) => `${c.voxel}/${c.level}`,
    pack: ({ at, cells, doors, entries }, key) => {
      let [voxel, level] = halves(key)
      return {
        level,
        voxel: Number(voxel),
        at,
        cells: raw(Int32Array.from(cells.keys())),
        heights: raw(Float64Array.from(cells.values())),
        doors,
        entries,
      }
    },
    open: ({ at, cells, heights, doors, entries }) => {
      let { buffer, byteOffset, byteLength } = cells as Uint8Array
      let js = new Int32Array(buffer, byteOffset, byteLength / 4)
      let ys = doubles(heights)
      return streetOf({
        at: at as Kept<'street'>['at'],
        cells: new Map(Array.from(js, (j, i) => [j, ys[i]])),
        doors: doors as Kept<'street'>['doors'],
        entries: entries as Kept<'street'>['entries'],
      })
    },
  },
  structures: {
    key: (c) => c.level as string,
    pack: (props, level) => ({ level, props }),
    open: ({ props }) => props as Prop[],
  },
  furnishings: {
    key: (c) => `${c.voxel}/${c.level}`,
    pack: (props, key) => {
      let [voxel, level] = halves(key)
      return { level, voxel: Number(voxel), props }
    },
    open: ({ props }) => props as Prop[],
  },
  profile: {
    key: (c) => c.look as string,
    pack: ({ room, planes }, look) => ({ look, room, planes }),
    open: ({ room, planes }) => ({ room, planes }) as Kept<'profile'>,
  },
  route: {
    key: (c) => `${c.ground}/${c.ends}`,
    pack: (path, key) => {
      let [ground, ends] = halves(key)
      return { ground, ends, path }
    },
    open: ({ path }) => path as Kept<'route'>,
  },
  forage: {
    key: (c) => c.level as string,
    pack: (nodes, level) => ({ level, nodes }),
    open: ({ nodes }) => nodes as Kept<'forage'>,
  },
  wildlife: {
    key: (c) => c.level as string,
    pack: ({ dens, homes }, level) => ({ level, dens, homes }),
    open: ({ dens, homes }) => ({ dens, homes }) as Kept<'wildlife'>,
  },
}
type Kept<W extends keyof Memos> = Memos[W] extends Memo<infer T> ? T : never

let memoEid = (word: keyof Memos, key: string): Eid =>
  derivedEid(`${word}|${key}`)

let memoOf = <W extends keyof Memos>(
  page: Client,
  word: W,
  most: number,
): Memo<Kept<W>> => {
  let form = FORMS[word] as Form<Kept<W>>
  let rows = table(
    page,
    word,
    line`.${word}`,
    (seq) => line`.${word}.seq<${seq}`,
    most,
    form.open,
  )
  let at = naming((key: string) => memoEid(word, key))
  let fill = (values: [string, Kept<W>][]) =>
    rows.put(values.map(([key, value]) => [at(key), form.pack(value, key)]))
  return {
    get: (key) => rows.get(at(key)),
    put: (key, value) => {
      fill([[key, value]])
      return rows.get(at(key)) ?? value
    },
    fill,
    drop: (take) => rows.drop((comp) => !take || take(form.key(comp))),
  }
}

/** Shelves that are rows of the page's graph, holding at most `most` chunks
 * of ground at each voxel size and of what stands in them, and of each memo. */
export let shelves = (
  page: Client,
  most: Partial<Record<Word, number>> = {},
): Shelves => {
  let { ground, walls, planted, ...rest } = {
    ground: PATCHES,
    walls: WALLS,
    planted: PLANTED,
    ...MOST,
    ...most,
  }
  return {
    ground: (voxel) =>
      shelfOf(
        table<Patch>(
          page,
          'ground',
          line`.ground.voxel=${voxel}`,
          (seq) => line`.ground.voxel=${voxel}&.ground.seq<${seq}`,
          ground,
          patch,
        ),
        (ci, ck) => groundEid(voxel, ci, ck),
        (_ci, _ck, p) => packed(p),
      ),
    walls: (voxel) =>
      shelfOf(
        table<Wall[]>(
          page,
          'walls',
          line`.walls.voxel=${voxel}`,
          (seq) => line`.walls.voxel=${voxel}&.walls.seq<${seq}`,
          walls,
          (comp) => comp.walls as Wall[],
        ),
        (ci, ck) => derivedEid(`walls|${voxel}|${ci}|${ck}`),
        (ci, ck, walls) => ({ voxel, ci, ck, walls }),
      ),
    planted: shelfOf(
      table<Prop[]>(
        page,
        'planted',
        line`.planted`,
        (seq) => line`.planted.seq<${seq}`,
        planted,
        (comp) => comp.props as Prop[],
      ),
      (ci, ck) => derivedEid(`planted|${ci}|${ck}`),
      (ci, ck, props) => ({ ci, ck, props }),
    ),
    memos: {
      road: memoOf(page, 'road', rest.road),
      street: memoOf(page, 'street', rest.street),
      structures: memoOf(page, 'structures', rest.structures),
      furnishings: memoOf(page, 'furnishings', rest.furnishings),
      profile: memoOf(page, 'profile', rest.profile),
      route: memoOf(page, 'route', rest.route),
      forage: memoOf(page, 'forage', rest.forage),
      wildlife: memoOf(page, 'wildlife', rest.wildlife),
    },
  }
}

/** The memos a world worker borrows from the page, and hands back what it had
 * to make of. */
export let SHARED = [
  'road',
  'street',
  'structures',
  'furnishings',
  'profile',
] as const
export type Shared = typeof SHARED[number]
/** Values of the shared memos as rows hold them, to cross between threads. */
export type Rows = Partial<Record<Shared, Comp[]>>

/** What a memo's values are as rows. */
export let packMemo = <W extends Shared>(
  word: W,
  values: Iterable<[string, Kept<W>]>,
): Comp[] =>
  [...values].map(([key, value]) =>
    (FORMS[word] as Form<Kept<W>>).pack(value, key)
  )

/** Keep rows from another thread in these memos. */
export let fillMemos = (into: Pick<Memos, Shared>, rows: Rows): void => {
  let fill = <W extends Shared>(word: W) => {
    let form = FORMS[word] as Form<Kept<W>>
    let memo = into[word] as unknown as Memo<Kept<W>>
    let fresh = (rows[word] ?? []).filter((c) => !memo.get(form.key(c)))
    memo.fill(fresh.map((c) => [form.key(c), form.open(c)]))
  }
  for (let word of SHARED) fill(word)
}

/** The values of these names the page's graph holds, for a thread given that
 * graph. */
export let borrowMemos = async (
  page: Pick<Access, 'get'>,
  names: Partial<Record<Shared, string[]>>,
): Promise<Rows> => {
  let ids = SHARED.flatMap((word) =>
    (names[word] ?? []).map((key) => memoEid(word, key))
  )
  if (!ids.length) return {}
  let rows = await page.get(ids)
  return Object.fromEntries(SHARED.map((word) => [
    word,
    rows.flatMap((row) => row?.[word] ? [row[word] as Comp] : []),
  ]))
}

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

/** Generated scenery stays in a graph without store watches or disk effects. */
export let scenery = () => client(loadVocab(groundWords), [], { vault: false })
