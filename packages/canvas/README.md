# @yaks/canvas

Represents canvases, cards, viewports and split layouts as graph components, and
supplies the geometry functions a client renders them with. The application
draws the layout and handles input.

```sh
deno add jsr:@yaks/canvas
# or: npx jsr add @yaks/canvas
```

## Terms

Each is a [component](../graph/README.md#data-model) of this package:

- A **canvas** (`canvas`) is a plane that cards are placed on.
- A **card** (`card{target, view}`) shows one entity, `target`, in a view.
- A **pin** (`pin{canvas, x, y, w, h, z}`) places a card on a canvas: its
  top-left corner, size and stacking order, in canvas units.
- A **client** (`client{user_agent, actor, ip}`) is one open window.
- A **camera** (`camera{client, canvas, x, y, zoom, w, h}`) is where one client
  looks at one canvas: the viewport's centre, scale and size in screen pixels.
- A **cursor** (`cursor{client, target, view}`) is what one client has open.
- A **layout** (`layout{root}`) is a split of the screen, the other way to
  arrange the same entities. A **pane**
  (`pane{layout, parent, dir, size, order, content, view}`) is one region of it,
  split side by side (`dir: 'h'`) or stacked (`'v'`).
- A **fold** (`fold{client, board, statuses}`) is the sections of a board one
  client has collapsed.
- A **shelf** (`shelf{client}`) marks an entity one client holds off the canvas.

Layout state is ordinary graph data, so other clients and tools query and change
it as they do the application's content. Every component declares
[`sync: "server"`](../vocab/README.md#state-lifetimes), the per-client ones too,
so a second window can restore a viewport and a tool can move somebody's cursor.
The schema opens no connection by itself; [@yaks/sync](../sync/README.md) does.

## Cards on a canvas

`canvas()` is the graph plugin. `card.target` declares `death: cascade`, so
deleting the entity a card shows deletes the card in the same transaction.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { canvas, canvasDoc } from '@yaks/canvas'
import { equal } from '@yaks/testing'

let vocab = loadVocab([canvasDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [canvas()] })

let [wall, shown, card] = [mint(), mint(), mint()]
await g.apply([
  { entity: { eid: wall }, canvas: {} },
  { entity: { eid: shown }, canvas: {} },
  {
    entity: { eid: card },
    card: { target: shown, view: 'Tile' },
    pin: { canvas: wall, x: 0, y: 0, w: 320, h: 200 },
  },
])
let [placed] = await g.read(`.pin.canvas=${wall}&.card`)
equal(placed.card, { target: shown, view: 'Tile' })

await g.apply([{ entity: { eid: shown }, $delete: true }])
equal(await g.read('.card'), [])
```

## Geometry

Plain functions over numbers, with no DOM and no unit, so a browser client and a
terminal client compute the same result.

```ts
import {
  bounds,
  frame,
  overlaps,
  place,
  rect,
  top,
  visible,
  world,
  zoomed,
} from '@yaks/canvas'
import { equal } from '@yaks/testing'

let pins = [
  { x: 0, y: 0, w: 320, h: 200, z: 1 },
  { x: 400, y: 0, w: 320, h: 200, z: 2 },
]
let camera = { x: 0, y: 0, zoom: 1, w: 1200, h: 800 }

equal(bounds(pins), { x: 0, y: 0, w: 720, h: 200 })
equal(overlaps(rect(pins[0]), rect(pins[1])), false)
equal(top(pins), 2) // the frontmost stacking order
equal(world(camera), { x: -600, y: -400, w: 1200, h: 800 })
equal(visible(camera, pins), pins)
equal(place(pins, { w: 320, h: 200 }), { x: 744, y: 0 }) // the next card
equal(frame(pins, { w: 1200, h: 800 }), {
  x: 360,
  y: 100,
  zoom: 1.5,
  w: 1200,
  h: 800,
})
equal(zoomed(99), 4) // ZOOM_MIN to ZOOM_MAX
```

`place` tries positions left to right, then top to bottom, inside the bounds of
the pins, leaving a gap of 24 units. When none is free it answers the position
to the right of everything; an empty canvas starts at the origin.

## Search-link drops

`searchBoard(url, origin)` reads a local `/?<query>` link as the document and
board a canvas drop creates. A foreign URL or another page answers null.

```ts
import { searchBoard } from '@yaks/canvas'
import { equal } from '@yaks/testing'

equal(searchBoard('https://a.test/?q=.task', 'https://a.test'), {
  doc: { title: '.task', body: '' },
  board: { query: '.task' },
})
equal(searchBoard('https://b.test/?q=.task', 'https://a.test'), null)
```

## Exports

| export                            | what it is                                              |
| --------------------------------- | ------------------------------------------------------- |
| `canvasDoc`                       | the vocabulary, to load beside your own                 |
| `canvas()`                        | the graph plugin                                        |
| `CANVAS`, `CARD`, `PIN`, …        | the component names; `PER_CLIENT` is the per-window set |
| `Card`, `Pin`, `Camera`, `Cursor` | the component types                                     |
| `Point`, `Size`, `Rect`           | the geometry types                                      |
| `rect`, `bounds`, `overlaps`      | a pin's box, the box around many, whether two overlap   |
| `top`, `place`                    | the frontmost stacking order, where the next card goes  |
| `world`, `visible`, `frame`       | what a camera sees, and the camera that fits all pins   |
| `zoomed`, `ZOOM_MIN`, `ZOOM_MAX`  | the one zoom range                                      |
| `searchBoard`                     | a dropped search link as a board                        |
| `./vocab`                         | `canvasDoc` and `docs`                                  |
| `./graph`                         | `plugins()`, the facet a config names                   |

## Limits

The package renders nothing and computes no layout beyond where a new card goes.
It declares no `before` ordering between a card and the application's content
components: the vocabulary that combines them decides that. It runs on Deno,
Node and in the browser, and depends on [@yaks/graph](../graph/README.md).
