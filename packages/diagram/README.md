# @yaks/diagram

Draws the [entities](../graph/README.md#data-model) a query selects, and the
references between them, as SVG. A drawing keeps each entity where it was as the
graph changes, so what a write adds is drawn in beside what it names.

## Terms

The **selection** is the [bundles](../graph/README.md#data-model) being drawn,
such as a query's answer. The **sheet** is the area they are drawn on, `width`
by `height` in its own units, and an entity's **place** is its position on it. A
**node** is an entity drawn as a shape, and a **link** is a line between two
nodes. A **tangle** is something that makes a layout hard to read, such as two
shapes too close.

## What it offers

- `layout(bundles, options?)` places a selection. It is pure: bundles in, a
  `Layout` of nodes and links with positions out.
- `svg(layout, options?)` draws a layout as one `<svg>` string.
- `tangles(layout)` lists what makes a layout hard to read, as `svg()` draws it,
  and `knots(layout, only?)` says what each involves. Both are pure.
- `progress(layout, reached)` and `tip(layout, drawn)` say how far a pen has
  drawn each part as a reader moves through a story, and where the pen is. Both
  are pure.
- `ink(svg, layout, drawn)` puts that on a drawing in a page.
- `mount(sheet, { graph, query })` keeps an element drawing a graph's answer to
  a query, again after every commit.
- `css` is the stylesheet a drawing is meant to wear.

```ts
import { layout, svg } from '@yaks/diagram'
import { assert, assertEquals } from '@std/assert'

let book = { entity: { eid: '0a' }, doc: { title: 'Dune' } }
let review = { entity: { eid: '0b' }, review: { of: '0a', stars: 5 } }
let drawn = layout([book, review])
assertEquals(drawn.links.map((l) => l.name), ['review.of'])
assert(svg(drawn).includes('>Dune</text>'))
```

## What is drawn

A node shows its short id (`label`), its title, and its components. The title is
`doc.title`, else the first line of `doc.body`, else `file.path`, cut to fit its
shape. The components `entity`, `created` and `updated` are left off the list
(`quiet` changes that).

Its shape comes from its components (`SHAPES`, or `options.shapes`): a person is
a circle, a persona or session a hexagon, a comment a note with a folded corner,
and anything else a box. A component's `status` (a task's) is written at the
box's top right beside a mark.

A link is one of:

- an entity with `edge{from, to}`, drawn as a line rather than a box, with a
  diamond, its other components as its name (`contains`, `requires`) and its
  short id;
- a property whose value, or one of whose values, is another drawn entity's eid,
  named `comp.prop` (`comment.target`). `updated` and every `via` are not drawn,
  since they would join everything to its writer.

A reference to an entity outside the selection draws nothing, so the query
decides how much of the graph is on the sheet.

```ts
import { layout } from '@yaks/diagram'
import { equal } from '@yaks/testing'

let ann = { entity: { eid: '0a' }, person: {}, doc: { title: 'Ann' } }
let task = { entity: { eid: '0b' }, task: { status: 'done' } }
let edge = {
  entity: { eid: '0c' },
  edge: { from: '0b', to: '0a' },
  contains: {},
}
let drawn = layout([ann, task, edge], { label: (b) => b.entity.eid })
equal(drawn.nodes.map((n) => [n.label, n.shape, n.state]), [
  ['0a', 'round', undefined],
  ['0b', 'box', 'done'],
])
equal(drawn.links.map((l) => [l.name, l.eid]), [['contains', '0c']])
```

## Places

`layout(bundles, { was })` keeps every entity of `was` where it was, with its
`order`, and every line between two of them keeps its bend and the place of its
name. A new entity `at` gives a place (fractions of the sheet's width and
height, by its eid, label or bundle) goes there. Each other new entity is placed
one at a time, the one with the most lines to what is already placed first, at
the cheapest free spot. A spot costs more when:

- it is within `APART` of another shape;
- a line already drawn runs through it, or one of its own lines would cross a
  line, run through a shape, or leave a shape at nearly the angle of another;
- its lines are far from about 110 long between the shapes' rims, or too short
  to write their names on;
- a shape already placed cannot be reached from it in a straight line, since a
  later line to it would cross something;
- it is far from the sheet's middle, or below the sheet's bottom.

An actor (a round or hex shape: a person, persona or session) keeps to a side of
the sheet, the one with fewer actors, so what names both lands between them.
When no spot is free the sheet grows downward, so `height` can come back larger
than asked. An entity that leaves the selection gives up its place.

```ts
import { layout } from '@yaks/diagram'
import { equal } from '@yaks/testing'

let book = { entity: { eid: '0a' }, doc: { title: 'Dune' } }
let review = { entity: { eid: '0b' }, review: { of: '0a' } }
let first = layout([book])
let next = layout([book, review], { was: first })
equal([next.nodes[0].x, next.nodes[0].y], [first.nodes[0].x, first.nodes[0].y])
equal(next.nodes.map((n) => n.fresh), [false, true])

// `at` places a new entity, here two on the same spot, which is a tangle.
let other = { entity: { eid: '0c' }, doc: { title: 'Emma' } }
let piled = layout([book, other], { at: () => [0.5, 0.5] })
equal([piled.nodes[0].x, piled.nodes[1].x], [piled.width / 2, piled.width / 2])
```

A line is straight unless something is in its way: once both its ends are placed
it takes the `bend` (how far its middle sits to one side) that runs through no
shape, crosses fewest lines and keeps clear of the lines beside it. Its `mid` is
how far along it its name is written, the spot nearest the middle that covers no
shape and no other name.

`tangles(layout)` names what is still tangled, with the short ids it involves:
shapes too close, a line through a shape, lines that cross or run over each
other, and a name written on a shape or another name. `knots(layout, only?)`
gives the same, each with the keys of the shapes and lines it involves (a node's
eid, a link's key), and with `only` just those that involve one of them.

```ts
import { knots, layout, tangles } from '@yaks/diagram'
import { equal } from '@yaks/testing'

let book = { entity: { eid: '0a' }, doc: { title: 'Dune' } }
let other = { entity: { eid: '0c' }, doc: { title: 'Emma' } }
let piled = layout([book, other], { at: () => [0.5, 0.5] })
equal(knots(piled).map((k) => k.keys), [['0a', '0c']])
equal(tangles(piled), knots(piled).map((k) => k.said))
equal(tangles(layout([book, other])), [])
```

### Making room

When a newcomer's lines are tangled from the spot it took, the layout tries
again, judging each arrangement by `knots`, and keeps the first in which nothing
that joined or moved is tangled:

1. the newcomer at its other spots, those whose lines route clear first, and
   along the foot of the drawing nearest what it names, where what is outside
   everything can reach round it;
2. then an entity in its way moved 40, 80 and then 120 units, away from the
   newcomer's spot first, with the newcomer at each of those spots again.

In its way is what the newcomer's tangles involve, and what names two of the
entities it names, and so wants the same spot. When no arrangement is clear, the
one that adds fewest tangles wins, then the one that moves least. Each
arrangement draws the whole drawing again, so a drawing of n entities tries at
most 4000 / n² of them: 40 of ten, and none of more than 63.

A node that moved keeps its `order` and `stage`, and `moved` says where it was;
each line to it is drawn again, and its `moved` holds the bend and the place of
its name it had.

The placement is greedy and, but for making room, keeps what is placed, so it
cannot foresee a line that arrives later between two entities already placed; a
bend is how such a line gets around. Libraries were weighed for this: dagre and
elkjs lay out a whole graph at once, so what is placed moves as the graph grows,
and d3-force can hold placed nodes still but does not weigh crossings.

Every node and link carries `fresh`, true when it joined in this layout, and
`stage`, the `options.stage` it joined in (default 0).

`label` names a bundle's short id. Its default is the eid's handle
(`#a3f19c024b`); `mount` passes [@yaks/id](../id/README.md)'s `human(vocab)`, so
a numbered task reads `T-7`.

## The drawing

`svg()` emits classes and custom properties, never colours:

| class                                                | what it is                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| `Diagram`                                            | the `<svg>` (or `options.class`)                                     |
| `Diagram_Node`, `-box` / `-round` / `-hex` / `-note` | a shape's group, with `data-key`, `data-eid` and `data-comps`        |
| `Diagram_Fill`, `Diagram_Stroke`                     | a shape's inside and outline                                         |
| `Diagram_Id`, `Diagram_Title`, `Diagram_Comps`       | a shape's three lines of text                                        |
| `Diagram_Mark`, `Diagram_State`, `is-<status>`       | a status's mark and word                                             |
| `Diagram_Link`, `-edge` / `-ref`                     | a line's group, with `data-key`, `data-from`, `data-to`, `data-name` |
| `Diagram_Line`, `Diagram_Name`, `Diagram_Sub`        | a line, its name and an edge's short id                              |
| `Diagram_Dia`                                        | an edge's diamond                                                    |
| `Diagram_Pen`                                        | the pen, hidden until `ink()` puts it on a stroke                    |
| `is-new`, `--i`                                      | joined in this layout; `--i` is its turn to be drawn                 |
| `is-moved`                                           | a shape that moved in this layout to make room                       |

Each stroke has `pathLength="1"`, so a stylesheet draws it in with
`stroke-dashoffset`. `css` does that: each new shape, then the lines to it, is
drawn in one after another like a pen. It reads `--diagram-line`,
`--diagram-soft`, `--diagram-fill`, `--diagram-paper`, `--diagram-glow`,
`--diagram-font` and `--diagram-pen` (a stroke's duration), and draws nothing in
under `prefers-reduced-motion`.

What moved to make room glides there from where it was, easing in and out over
0.9 s, so a reader's eye can follow it: a shape with `is-moved` and an
`<animateTransform>`, each line to it with an `<animate>` of its path, and the
line's name carried along. SMIL is used because CSS cannot animate a path's `d`
in every browser. `svg(layout, { still: true })` draws it where it is, and
`mount` passes `still` under `prefers-reduced-motion`.

## Drawing it in as a reader goes

A page that tells a story in stages (steps a reader scrolls through) stamps what
each stage adds with `stage`, then says how far each stage has come in:

- `progress(layout, reached)` gives each item (by its key: a node's eid, a
  link's key) how far it is drawn, 0 to 1, when stage `s` has come `reached(s)`
  of the way. A stage's items are drawn one after another, each shape followed
  by the lines that now reach it (`strokes`).
- `tip(layout, drawn)` is where the pen is: the latest item still being drawn,
  as far along its outline or line as it has come, with its `stage`, so a page
  can point from the step to the part it draws.
- `ink(svg, layout, drawn)` puts it on a drawing in a page: each item gets
  `is-gone`, `is-drawing` or `is-drawn` and its stroke's dash offset, and the
  pen moves to the tip. The drawing gets `is-inked`, which turns off the
  time-driven drawing in of `css`.

```ts
import { ink, layout, progress, svg, tip } from '@yaks/diagram'
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let book = { entity: { eid: '0a' }, doc: { title: 'Dune' } }
let review = { entity: { eid: '0b' }, review: { of: '0a' } }
let first = layout([book])
let both = layout([book, review], { was: first, stage: 1 })
let drawn = progress(both, (stage) => stage == 0 ? 1 : 0.3)
equal(drawn.get('0a'), 1)
equal(tip(both, drawn)?.stage, 1)

let { document } = parseHTML(`<main>${svg(both)}</main>`)
equal(ink(document.querySelector('svg')!, both, drawn)?.stage, 1)
equal(document.querySelector('svg')!.classList.contains('is-inked'), true)
```

## Mounting

`mount(sheet, { graph, query, width?, height?, at?, shapes?, stage?, drawn?, failed?, steered?, viewed? })`
writes the drawing into `sheet.innerHTML` and draws again after every commit,
seen through an `effect` hook on the graph (one per graph, however many
drawings). Commits that land while it reads are drawn by one more read. It
returns:

- `query(q, stage?)`: draw another query's answer, keeping the places of what
  both select. It refuses as the graph refuses the query, and the old drawing
  stays.
- `redraw()`: read and draw again.
- `layout`: the layout last drawn.
- `view` and `show(view)`: the part of the sheet in view, and showing another
  (`undefined` shows all of it).
- `stop()`: stop following the graph and the reader's gestures.

```ts
import { mount } from '@yaks/diagram'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
    note: {
      component: true,
      properties: { on: { type: 'string', format: 'uuid' } },
    },
  },
})
let g = graph({ vocab, storage: ram(vocab) })
let dune = mint()
await g.apply([{ entity: { eid: dune }, doc: { title: 'Dune' } }])
let sheet = { innerHTML: '' }
let drawing = mount(sheet, { graph: g, query: '.doc' })
await drawing.redraw()
equal(sheet.innerHTML.includes('Dune'), true)

await g.apply([{ entity: { eid: mint() }, note: { on: dune } }])
let both = await drawing.query('.doc|.note')
equal(both.links.map((l) => l.name), ['note.on'])
drawing.stop()
```

`stage()` is asked as each commit lands, and what the commit adds is stamped
with its answer. `drawn(layout)` is told each layout once it is in the sheet.
`failed(err)` is told when a redraw after a commit fails; its default is
`reportError`.

A page wires clicks itself, from `data-eid` on the box it reaches.

## Zooming and panning

A **view** is the part of the sheet in view, `[x, y, width, height]` in the
sheet's units. `zoom(layout, view, k, [fx, fy])` zooms by `k` about a point
given as fractions of the view, which stays where it is;
`pan(layout, view,
dx, dy)` moves it. Both are pure and keep the view on the
sheet, between all of it and a sixth of it across. `whole(layout)` is all of it,
`zoomed(layout,
view)` says whether less is shown, and `within(view, point)`
says where a point of the sheet is, as fractions of the view.

```ts
import { layout, pan, whole, within, zoom, zoomed } from '@yaks/diagram'
import { equal } from '@yaks/testing'

let sheet = layout([{ entity: { eid: '0a' } }], { width: 600, height: 400 })
let view = zoom(sheet, whole(sheet), 2, [0.5, 0.5])
equal(view, [150, 100, 300, 200])
equal(zoomed(sheet, view), true)
equal(pan(sheet, view, 1000, 0), [300, 100, 300, 200])
equal(within(view, [300, 200]), [0.5, 0.5])
```

A drawing mounted in a page is steered by its reader
(`steer(el, { layout,
view, set })`, unless `steered: false`):

- a pinch, on a touch screen or a trackpad (which a browser reports as a wheel
  with ctrl held), or ctrl-scroll, zooms about where it happens;
- a drag pans, once zoomed in;
- plain scrolling scrolls the page, and so does one finger on a drawing shown
  whole (`touch-action: pan-x pan-y`, `none` once zoomed);
- the click that ends a drag or a pinch is stopped before it reaches the page.

The sheet gets `is-zoomed` while zoomed in, and `css` gives it a grab cursor.
What is in view is kept as the graph changes, and `viewed(view)` is told each
time it changes, so what a page draws over the drawing can follow it.
