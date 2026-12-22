# @yaks/voxel

Voxel geometry over plain values. Mesh a voxel grid or a set of boxes into
packed quads, select chunks by distance and detail, cache heightfield charts for
a map, and walk a body over the ground. The root and geometry subpaths have no
runtime dependencies, renderer, graph or game world and run in a page or a
worker. The `/three` subpath draws these values with Three.js; nothing in the
root imports it.

The page reads its game's graph and passes values here. A renderer consumes the
packed arrays; a game supplies chunk and sheet sizes. There are no stored words
or save migrations.

## Terms

- A **quad** is one flat four-cornered face.
- A **mesh** (`Out`) is the triangles being written, as plain arrays. A **packed
  mesh** (`Packed`) is the same in the typed arrays a GPU takes.
- A **box** (`Box`) is a low corner, a size, a color and optionally the width of
  its edge rounding, in metres. A **voxel model** (`Vox`) is a map of filled
  cells on a grid.
- A **chunk** is one square of the world, `[ci, ck]`, and its **detail** (`lod`)
  is how finely it is drawn, 0 the finest.
- A **chart** is one chunk's picture for a map. A **sheet** is a larger canvas
  holding many charts.
- A **rig** (`Rig`) describes a jointed figure's parts, and a **puppet**
  (`Puppet`) is that figure drawn and moved.

## Geometry

`@yaks/voxel/mesh` supplies the quad writer (`out`, `quad`, `pack`) and voxel
models (`box`, `ball`, meshed by `blob`). `@yaks/voxel/boxes` turns a list of
boxes into a mesh with `cuboids`: a later box is worn over an earlier one, and
no two faces share a plane (`fights` lists the ones that would).
`@yaks/voxel/light` bakes lamp light into a mesh (`light`, `warmth`), so a
worker meshing a building lights it too. All three are also exported from
`@yaks/voxel`.

```ts
import { blob, box, cuboids, fights, light, out, pack } from '@yaks/voxel'
import { equal, ok } from '@yaks/testing'

let crate = cuboids(out(), [[[0, 0, 0], [1, 1, 1], 0x80c020]])
let packed = pack(crate)
equal([packed.pos.length / 3, packed.idx.length / 3], [24, 12])
equal(fights(packed), [])

let cells = box(new Map(), [0, 0, 0], [1, 1, 1], 0x806040)
ok(blob(out(), cells, 0.5).idx.length)

light(crate, [{ at: [2, 0.5, 0.5], size: 2 }]) // a lamp beside the crate
ok(crate.edge.some((e, i) => i % 4 == 2 && e >> 4 > 0))
```

## Three.js presentation

`@yaks/voxel/three` draws these values with Three.js, separately from the
worker-safe root:

- `geometry` makes a `BufferGeometry` from a packed mesh without copying it.
- `soft`, `sight`, `cut`, `flash` and `night` provide the voxel material and its
  cutaway, lighting and flash uniforms.
- `partOf`, `limb`, `knit` and the other box-part helpers assemble jointed box
  models.
- `puppet` animates a caller-supplied rig from `Act` values. Creature designs,
  equipment and animation policy stay with the app.

```ts
import { cuboids, out, pack } from '@yaks/voxel'
import { geometry, puppet } from '@yaks/voxel/three'
import { equal } from '@yaks/testing'

let mesh = pack(cuboids(out(), [[[0, 0, 0], [1, 1, 1], 0x806040]]))
equal(geometry(mesh).getAttribute('position').count, 24)

let figure = puppet({
  height: 1,
  gait: 'walk',
  bite: 'lunge',
  fall: 'topple',
  parts: [{
    name: 'body',
    pivot: [0, 0, 0],
    boxes: [[[-0.5, 0, -0.5], [1, 1, 1], 0x806040]],
  }],
})
figure.animate(
  { speed: 0, air: false, swing: -1, hurt: 0, roll: -1, down: true, t: 0 },
  0,
)
equal(figure.root.children[0].rotation.z, Math.PI / 2) // fallen over
```

Three.js is shared with the page and [@yaks/stage](../stage/README.md) by the
platform compiler. Stage knows no voxels: for its instancing cache, adapt a
packed-quad template with `(...args) => template(...args).then(geometry)`. The
rendering exports need a browser; worker meshers import `@yaks/voxel/mesh` or
the root.

## Chunk detail

`@yaks/voxel/stream`'s `wanted` lists the chunks to draw, nearest first. Give it
the chunk's side in metres, the focus, the sight distance and each chunk's
current detail. `RINGS` and `COARSER` describe the detail levels; a margin keeps
chunks on a ring or sight boundary from flickering. An optional last argument
bounds a world to chunks zero through that many minus one.

```ts
import { wanted } from '@yaks/voxel/stream'
import { equal } from '@yaks/testing'

equal(wanted(32, -16, -16, 1, () => undefined), [
  { ci: -1, ck: -1, lod: 0, d: 0 },
])
```

## Charts

`chartbook(chunkSize)` keeps completed and in-flight charts. `keep(cell, make)`
stores one made as the world grows, `read(area, visible, load)` loads only the
visible cells that are missing, and `clear()` retires every chart when the
source designs change. A rejected load can be tried again.
`cellsOf(area, chunkSize)` lists the cells a square intersects. A square is
`[x, z, side]`.

`chartsheet(side, make)` places chart pixels into sheets, each once. `make`
returns `{ image, put(pixels, x, z) }`, so the package never creates a DOM
canvas. The function it returns takes charts and returns the visible sheets.

```ts
import { cellsOf, chartbook, chartsheet } from '@yaks/voxel'
import { equal } from '@yaks/testing'

equal(cellsOf([-16, 0, 32], 16), [[-1, 0], [0, 0], [-1, 1], [0, 1]])

let loads = 0
let book = chartbook<string>(16)
let load = ([ci, ck]: [number, number]) => {
  loads++
  return Promise.resolve(`${ci},${ck}`)
}
equal(await book.read([0, 0, 32], ([ci]) => ci == 0, load), [
  { image: '0,0', box: [0, 0, 16] },
  { image: '0,1', box: [0, 16, 16] },
])
await book.read([0, 0, 32], () => true, load)
equal(loads, 4) // the two kept cells weren't loaded again

let canvases = 0
let sheets = chartsheet(256, () => ({ image: ++canvases, put: () => {} }))
let pixels = new Uint8ClampedArray(16 * 16 * 4)
equal(
  sheets([
    { image: pixels, box: [0, 0, 16] },
    { image: pixels, box: [16, 0, 16] },
  ]),
  [{ image: 1, box: [0, 0, 256] }],
)
```

## In a yaks app

Declare `"@yaks/voxel": "platform"` in `package.json` and import the root or the
subpaths above. The running platform compiler must carry the package before you
deploy an app that imports it. The page reads its game's graph and passes plain
values here; this package stores nothing.

## Tests

```sh
deno task test packages/voxel
```
