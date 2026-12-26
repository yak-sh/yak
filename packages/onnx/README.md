# @yaks/onnx

Runs ONNX models from data and decodes raster images for inference. The package
for a model decides how to prepare its inputs and interpret its outputs;
[@yaks/face](../face/README.md) is one.

A **model** is `{url, sha256}`: where its weights are and the digest they must
match. A large `file:` model can be kept in `pieces`: `{url, sha256, pieces: 3}`
reads the files `url.0`, `url.1` and `url.2` as one. A **tensor** is
`{type, data, dims}`, and models take and return them by name.

| Export              | What it offers                                  |
| ------------------- | ----------------------------------------------- |
| `@yaks/onnx`        | the `Model`, `Tensor`, `Run` and `Pixels` types |
| `@yaks/onnx/native` | `run`, on ONNX Runtime                          |
| `@yaks/onnx/image`  | `pixels`, `jpeg`, `InvalidImage`, on libvips    |

## Running a model

`run(model, inputs)` runs a CPU-compatible model and returns its named output
tensors. It reads the weights from a `file:` or HTTP URL of up to 512 MiB,
rejects them unless the SHA-256 matches, and keeps up to three sessions for
reuse. Calls run one at a time.

```ts ignore
// Needs a model's weights, which this package does not carry.
import type { Model } from '@yaks/onnx'
import { run } from '@yaks/onnx/native'

let model: Model = { url: 'file:///models/yunet.onnx', sha256: '…' }
let outputs = await run(model, {
  input: {
    type: 'float32',
    data: new Float32Array(3 * 320 * 320),
    dims: [1, 3, 320, 320],
  },
})
```

## Images

`pixels(bytes, side?)` decodes the first frame of a raster image into oriented
RGB pixels, shrunk to fit a `side` square when one is given. It accepts JPEG,
PNG, WebP, GIF, TIFF and the HEIF formats its libvips build supports, up to 48
million pixels, and rejects anything else with `InvalidImage`.
`jpeg(pixels,
rectangle)` encodes a rectangle of them as a JPEG of at most 640
pixels a side.

```ts
import { InvalidImage, jpeg, pixels } from '@yaks/onnx/image'
import { equal, throws } from '@yaks/testing'

let gif = Uint8Array.from(
  atob('R0lGODdhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs='),
  (c) => c.charCodeAt(0),
)
let photo = await pixels(gif)
equal([photo.w, photo.h, photo.rgb.length], [1, 1, 3])

let portrait = await jpeg(photo, { x: 0, y: 0, w: 1, h: 1 })
equal([...portrait.slice(0, 2)], [0xff, 0xd8])

let bad = await throws(() => pixels(new Uint8Array([1, 2, 3])))
equal(bad instanceof InvalidImage, true)
```

## Where it runs

yaks.app runs this code in a private Cloudflare Container. Its image
(`Dockerfile`) keeps ONNX Runtime and libvips outside the app Worker. Its `base`
stage holds the models and npm packages; the stage over it names each file of
ours the server loads, so a module it starts to import is added there.
Cloudflare's registry times out on a layer as large as the recognition model, so
the image keeps that model in pieces, a layer each.
