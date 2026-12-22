# @yaks/photo-filter

Photo filters for any yaks app: Warm, Vintage, B&W and the rest, drawn by a
WebGL shader on a live camera preview and on any stored photo. A filter never
changes the photo it shows. The original upload stays as it was sent, at full
size, and the filter chosen is a setting on the photo's
[entity](../graph/README.md#data-model) that can change at any time. A filtered
copy is made only when someone downloads or exports one.

A **filter** is data: a name, a title, its **steps** written as a CSS `filter`
value (`sepia(.2) saturate(1.25)`) and a **vignette** from 0 to 1. The steps
compose into one color **matrix**, so the shader does one multiply a pixel
whatever the filter. A **photo filter** is the setting kept on a photo's entity,
the `photo_filter{name, steps, vignette, strength}` component: the filter
chosen, its steps and vignette as they were when chosen, and how strongly it
applies.

```ts
import { apply, chosen, filters, uniforms } from '@yaks/photo-filter'
import { equal } from '@yaks/testing'

equal(filters.map((f) => f.title), [
  'Original',
  'Warm',
  'Vintage',
  'B&W',
  'Cool',
  'Vibrant',
  'Soft glow',
])
let setting = chosen('mono', 1)
equal(setting, {
  name: 'mono',
  steps: 'grayscale(1)',
  vignette: 0,
  strength: 1,
})
let red = apply(uniforms(setting).matrix, [1, 0, 0])
equal(red.map((c) => +c.toFixed(4)), [0.2126, 0.2126, 0.2126])
```

## In a yaks app

An app names the package as a `"platform"` dependency in its `package.json`, and
its store then keeps the `photo_filter` component on any entity:

```json
{ "dependencies": { "@yaks/photo-filter": "platform" } }
```

Upload the photo as it is, and write the filter beside it:

```js ignore
import { apply, upload } from './api/client.js'
import { chosen, filters } from '@yaks/photo-filter'
import { bake, decode, live, paint, snap } from '@yaks/photo-filter/draw'

// The camera's preview, filtered live; `pick` is the guest's choice.
let pick = chosen('warm')
let stop = live(previewCanvas, video, () => pick)

// Taking the picture keeps the frame unfiltered, and the filter as a setting.
let { eid } = await upload(await snap(video), { name: 'photo.jpg' })
await apply({ photo: { blob: eid }, photo_filter: pick })

// A stored photo (`row` is its entity), decoded once and painted again as the setting changes.
let picture = await decode(`./api/blob/${eid}`)
paint(canvas, picture, row.photo_filter)

// A download: the filtered copy, made now.
let copy = await bake(`./api/blob/${eid}`, row.photo_filter)
```

A file a guest picks or takes with the phone's own camera
(`<input type="file" accept="image/*">`) is the original as it is: upload the
file, not a canvas of it.

## Exports

| Export                                        | Purpose                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `filters`, `original`, `named(name, list)`    | The filters an app offers, and one by name; a name a list doesn't offer reads as `original` |
| `chosen(filter, strength, list)`              | The `photo_filter` value for a filter chosen by name or as itself                           |
| `uniforms(setting, list)`                     | The matrix and vignette a setting draws with; no setting draws the photo as it is           |
| `steps(css)`, `matrix(css, strength)`         | A CSS `filter` value's color functions, and the one matrix they make                        |
| `identity`, `chain(a, b)`, `apply(m, rgb)`    | Matrices: the one that changes nothing, `a` then `b` as one, a color through one            |
| `shade(pixels, width, height, uniforms)`      | The shader's arithmetic on RGBA bytes, in place                                             |
| `falloff(vignette, x, y)`, `fit(w, h, bound)` | The vignette's light at a point; a size scaled down to a longest side and a pixel count     |
| `paint`, `live`, `decode`, `bake`, `snap`     | From `@yaks/photo-filter/draw`: drawing in a browser                                        |
| `painter(make)`                               | From `@yaks/photo-filter/draw`: the same, on canvases `make` returns (a worker, a test)     |
| `photoFilterDoc`, `docs`                      | From `@yaks/photo-filter/vocab`: the `photo_filter` component's declaration                 |

An app can bring its own filters as a list of `{name, title, steps, vignette}`
and pass it where a function takes `list` or `filters`. A step is one of
`grayscale`, `sepia`, `saturate`, `hue-rotate`, `brightness`, `contrast` and
`invert`, with the amounts CSS gives them. Steps compose without clamping
between them, where a browser clamps after each, so a step that pushes a channel
past white before the next can differ slightly from the same CSS. `steps`
refuses anything else, `blur()` and `url()` included, and the store refuses a
`photo_filter` whose steps it would refuse.

```ts
import { chosen, fit, named, shade, steps, uniforms } from '@yaks/photo-filter'
import { equal, throws } from '@yaks/testing'

let mine = [{ name: 'dim', title: 'Dim', steps: 'brightness(.5)' }]
equal(named('warm', mine).name, 'original') // a filter this list doesn't offer

// The shader's arithmetic on the CPU, on one RGBA pixel.
let pixel = new Uint8ClampedArray([200, 100, 40, 255])
shade(pixel, 1, 1, uniforms(chosen('dim', 1, mine), mine))
equal([...pixel], [100, 50, 20, 255])

equal(fit(8064, 6048, { side: 4096 }), { width: 4096, height: 3072 })
await throws(() => steps('blur(2px)'), 'not a color filter function')
```

The component keeps the steps it was given, so retuning a filter in a later
release never changes a photo already filtered with it. One that keeps only a
`name` reads that filter's steps as they are now. `strength` moves every step
from changing nothing toward its amount: 0 is the photo as it is, 1 the whole
filter.

A graph that loads the declaration and checks writes against it
([admission](../graph/README.md#admission-and-schema-checks)) refuses steps the
shader can't draw and settings out of range:

```ts
import { graph } from '@yaks/graph'
import { admitSchema } from '@yaks/graph/schema'
import { chosen } from '@yaks/photo-filter'
import { photoFilterDoc } from '@yaks/photo-filter/vocab'
import { ram } from '@yaks/ram'
import { equal, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([photoFilterDoc])
let g = graph({ vocab, storage: ram(vocab), plugins: [admitSchema(vocab)] })
await g.apply([{ entity: { eid: 'p1' }, photo_filter: chosen('warm') }])
let [photo] = await g.read('.photo_filter')
equal(photo.photo_filter, chosen('warm'))
await throws(() =>
  g.apply([{ entity: { eid: 'p1' }, photo_filter: { steps: 'blur(2px)' } }])
)
```

## Drawing

`paint(canvas, picture, setting, {side, filters})` draws a picture (an
`ImageBitmap`, an image, a video's frame or a canvas) onto a canvas through the
setting. It sizes the canvas to the picture's shape at the canvas's displayed
width in device pixels, or the picture's own size when the canvas isn't shown;
`side` sets the longest side instead. Give it a canvas of its own: it draws with
a 2D context. Every `paint` on the page shares one WebGL2 context, so a gallery
of filtered photos holds one context however many photos it shows. A context the
browser loses is made again on the next paint. Where WebGL2 is missing, or can't
be made again, `shade` draws the same pixels on the CPU.

`live(canvas, video, setting)` paints a playing video every animation frame,
calling `setting()` each frame, and answers the function that stops it.

`decode(src)` reads a `Blob` or the address of one into an `ImageBitmap` turned
the way its camera's orientation tag says. Decode a stored photo once and paint
it again as its setting changes.

`bake(src, setting, {type, quality, filters})` decodes a photo and draws it
through the setting at full size, up to `PIXELS` (16,777,216, the largest canvas
iOS Safari draws) and the browser's largest texture, and encodes it: a JPEG at
quality 0.92 unless `type` and `quality` say otherwise. The copy carries none of
the original's embedded metadata, GPS included.

`snap(video, {type, quality})` is the video's current frame, unfiltered, at the
size the camera sends it: a JPEG at 0.95 unless told otherwise.

`painter(make)` gives the same four functions on canvases `make` returns. Here
they are stand-ins with a 2D context and no WebGL2, so `shade` draws, and the
browser's frame clock and image decoder are stand-ins too:

```ts
import { chosen } from '@yaks/photo-filter'
import { painter } from '@yaks/photo-filter/draw'
import { equal, lend } from '@yaks/testing'

let canvas = () => {
  let c = {
    width: 0,
    height: 0,
    pixels: new Uint8ClampedArray(),
    convertToBlob: async ({ type }) => new Blob([c.pixels], { type }),
    getContext: (kind) =>
      kind != '2d' ? null : {
        drawImage: (from) => c.pixels = from.pixels.slice(),
        getImageData: () => ({ data: c.pixels.slice() }),
        putImageData: (image) => c.pixels = image.data,
      },
  }
  return c
}
let { paint, live, bake, snap } = painter(canvas)
let red = {
  width: 1,
  height: 1,
  pixels: new Uint8ClampedArray([255, 0, 0, 255]),
}
let gray = [54, 54, 54, 255]
let shown = canvas()
paint(shown, red, chosen('mono'))
equal([...shown.pixels], gray)

let frames = []
let back = [
  lend('requestAnimationFrame', (frame) => frames.push(frame)),
  lend('createImageBitmap', async () => ({ ...red, close: () => {} })),
]
try {
  let video = { ...red, videoWidth: 1, videoHeight: 1, readyState: 4 }
  let preview = canvas()
  let stop = live(preview, video, () => chosen('mono'))
  frames.shift()() // the browser's next animation frame
  equal([...preview.pixels], gray)
  stop()

  let original = await snap(video)
  equal(original.type, 'image/jpeg')
  let copy = await bake(original, chosen('mono'))
  equal([...new Uint8Array(await copy.arrayBuffer())], gray)
} finally {
  back.forEach((restore) => restore())
}
```
