# @yaks/native

Loads a kit-built app's view and store outside a browser and turns its Preact
tree into native nodes that a host draws with its own widgets.

## Terms

The **kit** is [@yaks/ui](../ui/README.md)'s. A **host** here is the program
that draws with native widgets. To **paint** is to read the tree into **nodes**,
plain objects a host draws. A **look** (`Look`) is the style of each tag and
each CSS class. The app's **view** is the component its front page names, and
its **store** is its data over HTTP.

## Painting

Preact renders into [@yaks/dom](../dom/README.md)'s in-memory DOM, as it does
for a terminal. `mount(tree, look, drawn, { fell, follow })` renders the tree
and calls `drawn` with its painted nodes after every change; the answer unmounts
it.

```ts
import { mount, type Node } from '@yaks/native'
import { equal } from '@yaks/testing'
import { createElement as h } from 'react'

let seen: (Node | null)[] = []
let unmount = mount(
  h('button', { onClick: () => {} }, 'Save'),
  { tags: {}, classes: {} },
  (node) => seen.push(node),
)
await new Promise((r) => setTimeout(r))
let root = seen.at(-1)!
equal(root.kind, 'box')
let button = root.kind == 'box' ? root.children[0] : null
equal(button?.kind, 'text')
equal(button?.kind == 'text' && typeof button.press, 'function')
unmount()
```

The nodes are of these kinds:

- `box`: a flex box holding other nodes, pressable when the element takes a
  click;
- `text`: words in one text view, with nested styled runs (`b`, `a`, `code`, a
  `br`'s line break);
- `field`: an `input` or `textarea`, with the acts typing and submitting are and
  its `traits`, the keyboard its entry takes in React Native's `TextInput`
  terms: an email's, a number's or a password's from its `type` and `inputmode`,
  its return key from `enterkeyhint`, and whether submitting keeps the keyboard
  up (it does in a form with a submit button, so one entry follows another);
- `toggle`: a check box or radio, its label the words around it;
- `pick`: a `select`, its options and the act of choosing one;
- `drawing`: an `svg` (an icon, a chart), its shapes with their attributes and
  the look their classes give them;
- `image`: an `img`, its address and words;
- `web`: what only a browser draws (a canvas, a frame, a video), which a host
  shows as a notice that it is on the app's web page;
- a press on a `text` or `box`, which clicks the element, and submits its form
  when it is a submit button.

A tree that throws while it renders paints as a `web` notice saying what went
wrong, so a broken view never takes its host down. Every part of @yaks/ui's kit
paints as these nodes; embedded browser content paints as a `web` notice.

A closed `details` paints its `summary` alone, which a press opens, as a
browser's does.

`fell` hears what a broken tree threw, and `follow` is given each pressed link
no listener took. Call `unmount.wear(anotherLook)` to repaint the same mounted
tree, keeping the view's state. The DOM is one per process, so one tree is
mounted at a time. The package imports no platform and holds no widget, so it
runs and is tested anywhere. The iOS shell is a host that turns each node into a
React Native view, and `yak open` ([@yaks/browse](../browse/README.md)) is
another.

## Looks

`paint(element, look)` paints one element without mounting. A node's style is
its tag's defaults merged with the native style of each class it wears, read
from a `Look`. Words take the text style (colour, size, weight) of the boxes
around them, which a native box does not pass on by itself. What the look hides
(`display: 'none'`) is not painted.

`look(colors, composition?)` is the native look over a theme's colors: the tags'
defaults, and each class's style, which every @yaks/ui part carries beside its
terminal `sheet` (`native`). The composition's kits and skin, @yaks/ui's own by
default, say which parts there are and how they are worn, so a white-labelled
app themes the look with data alone. A host that receives the skin's colors and
class styles as data imports `mount` and `drawing` from `@yaks/native/paint`
instead, and builds its look with `drawing(colors, classes)`, keeping the
registry of themes and skins out of its bundle.

Each platform decides how a kit part is drawn there, or whether it is drawn at
all, and it need not look like the web:

- A host that has a control of its own for a part claims it by name in its look
  (`claims: ['Composer']`). The part's node says so (`as: 'Composer'`), and the
  host draws it its own way from what it holds: its field, its presses, its
  words. Each node in a claimed part carries the classes it wears of it
  (`parts`: `Composer_Send`, `Button-go`), and `partIn(node, 'Composer_Send')`
  finds one. Every other node is drawn as painted, so a part nobody claims still
  shows.
- The iOS shell's claims are `claims` from `@yaks/native/ios`, so a page showing
  a part as an iPhone draws it mounts with the same ones.
- A part's native entry, or the skin's in its place, may say `drawn: 'painted'`:
  a host that claims the part draws it from its painted boxes instead, in that
  entry's style.
- An entry of `display: 'none'` leaves the part out, claimed or not.

```ts
import { look } from '@yaks/native'
import { drawing } from '@yaks/native/paint'
import { themes } from '@yaks/ui'
import { equal } from '@yaks/testing'

let colors = themes.gouache.colors
equal(Object.keys(look(colors)).sort(), ['classes', 'tags'])
let own = drawing(colors, { Card: { padding: 16 } })
equal(own.classes.Card.padding, 16)
```

## In a browser

`Draw` from `@yaks/native/browser` draws a painted node as plain elements, laid
out as React Native lays out its views, so a look is seen with no phone.
Presses, fields and picks act as they do on one. A claimed part is drawn from
its painted boxes, since the phone's own control is only on a phone.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Draw } from '@yaks/native/browser'
import { equal } from '@yaks/testing'

let node = {
  kind: 'text' as const,
  key: 1,
  style: { fontSize: 20 },
  runs: ['Trips'],
}
let html = renderToStaticMarkup(h(Draw, { node }))
equal(html.includes('font-size:20px') && html.includes('Trips'), true)
```

The `./ui` facet uses it to put an iPhone column beside each specimen in
@yaks/ui's [style guide](../ui/README.md#style-guide), in the chosen skin's
native look. A part with no native entry, one left out on a phone, one the phone
draws as its own control (`@yaks/native/ios` `claims`) and one only a browser
draws each say so there.

## Loading an app

`@yaks/native/remote` is what a host outside a browser needs of the app itself,
each function taking the host's own `fetch`:

- `nativeOf(page, fetch)`: the view its front page names
  (`<link rel="yaks-native" href="view.ts">`), or `null`;
- `viewAt(url, carried, fetch)`: that module and what it imports by relative
  path, compiled from TypeScript, with the host's own copies of the app's
  `"platform"` packages (`carried`) standing in for them. Its default export is
  a component taking a `store`;
- `store(api, fetch)`: the app's store over HTTP.

```ts
import { nativeOf, store, Unloadable, viewAt } from '@yaks/native/remote'
import { equal, throws } from '@yaks/testing'

let files: Record<string, string> = {
  'https://a.yaks.app/trip/': '<link rel="yaks-native" href="view.ts">',
  'https://a.yaks.app/trip/view.ts': 'export default () => null',
  'https://a.yaks.app/trip/api/query?.bring': '[{"n":1}]',
}
let go = ((url: string) =>
  Promise.resolve(
    new Response(files[String(url)] ?? '', {
      status: files[String(url)] ? 200 : 404,
    }),
  )) as typeof fetch

let url = await nativeOf('https://a.yaks.app/trip/', go)
equal(url, 'https://a.yaks.app/trip/view.ts')
equal(typeof await viewAt(url!, {}, go), 'function')
equal(await store('https://a.yaks.app/trip/api', go).query('.bring'), [{
  n: 1,
}])
let missing = await throws(() => viewAt('https://a.yaks.app/x.ts', {}, go))
equal(missing instanceof Unloadable, true)
```

## Local app backends

`@yaks/native/app-runner` implements the host's app runner interface with a Deno
Worker per invocation. The host supplies a trusted, self-contained JavaScript
entry module (including the platform wrapper) and any cloneable bindings for the
installed release. It also supplies the outbound HTTP handler, which receives
the invocation's caller. Request and response bodies are transferred as streams.

Start Deno with `--unstable-worker-options` to disable inherited Worker
permissions. The adapter limits outbound requests and elapsed time, not
per-Worker CPU or memory. It is for trusted local code only, not isolation
between tenants. It does not install releases, emulate Cloudflare bindings, or
provide a serving route.
