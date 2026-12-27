# @yaks/face

Finds faces in uploaded photos and stores portrait crops. It also recognizes a
person's face across photos, where the space has consented to recognition.

A **detection** is where a face was found: a **box** (`{x, y, w, h}`, as
fractions of the oriented photo) and a score. A **portrait** is the JPEG cropped
around a face. **Recognition** compares faces by a vector computed from each,
and runs only while the space's **consent** holds.

```ts
import { detect, portrait } from '@yaks/face'
import { equal } from '@yaks/testing'

// Stands in for the model: one face, in the top left cell of the coarsest grid.
let run = () => {
  let out: Record<
    string,
    { type: 'float32'; data: Float32Array; dims: number[] }
  > = {}
  for (let stride of [8, 16, 32]) {
    let cells = (64 / stride) ** 2
    for (let [name, size] of [['cls', 1], ['obj', 1], ['bbox', 4]] as const) {
      out[`${name}_${stride}`] = {
        type: 'float32',
        data: new Float32Array(cells * size),
        dims: [1, cells, size],
      }
    }
  }
  out.cls_32.data[0] = out.obj_32.data[0] = 1
  out.bbox_32.data.set([0.5, 0.5, 0, 0])
  return Promise.resolve(out)
}

let photo = { w: 64, h: 64, rgb: new Uint8Array(64 * 64 * 3) }
let found = await detect(photo, run)
equal(found, [{ box: { x: 0, y: 0, w: 0.5, h: 0.5 }, score: 1 }])

// The crop around a box takes in the shoulders, in whole pixels.
equal(
  portrait({ x: 0.25, y: 0.25, w: 0.25, h: 0.25 }, { w: 1000, h: 1000 }),
  { x: 150, y: 192, w: 450, h: 471 },
)
```

`detect(pixels, run)` takes decoded pixels and a `Run` from
[@yaks/onnx](../onnx), and `yunet` is the model it asks for. A large photo is
read in overlapping tiles, and a face found twice is kept once.

## Tools and stored data

`face_detect` takes the SHA-256 eid returned by an app's `POST ./api/blob`. It
writes one `face{photo, box, score}` per detection, plus
`portrait{artifact, batch, offset, bytes}` for its JPEG crop. Retrieve the crop
at `./api/blob/<artifact>`. Pass `crop: false` to find faces without crops, and
call `face_crop` with a face eid to save its portrait later. Repeating a
detection on the same bytes and model finds the same entities. The photo limit
is 32 MiB, and a detection returns up to 100 faces.

The other tools queue work and record who a face is: `face_scan_photo` and
`face_index_photo` queue a photo's scan and its recognition index, `face_embed`
and `face_match` compute one face's vector and name it from a clear match,
`face_identify`, `face_unidentify` and `face_forget` confirm, remove and delete,
and `face_confirm_group` and `face_merge_group` handle a **group**: faces
believed to be one person whose name is unknown. `@yaks/face/vocab` declares
each tool and component.

## Matching

`@yaks/face/matches` ranks faces by their vectors. `confident` picks a person
only when the best score is at least `AUTOMATIC`, leads every other person by
`LEAD`, and was not rejected. `groups` joins unnamed faces that are alike.

```ts
import { confident, groups } from '@yaks/face/matches'
import { equal } from '@yaks/testing'

let found = [
  { face: 'f1', person: 'ada', score: 0.8 },
  { face: 'f2', person: 'bo', score: 0.6 },
]
equal(confident(found, new Set())?.person, 'ada')
equal(confident(found, new Set(['ada'])), undefined)

let vectors = new Map([
  ['a', new Float32Array([1, 0])],
  ['b', new Float32Array([0.9, 0.1])],
  ['c', new Float32Array([0, 1])],
])
let rows = ['a', 'b', 'c'].map((eid) => ({ entity: { eid } }))
equal(groups(rows, (eid) => vectors.get(eid) ?? null), [['a', 'b']])
```

## Alignment

Recognition reads a face turned upright. `align(landmarks)` maps a point of the
112-by-112 `template` to the photo, from five landmarks in the order right eye,
left eye, nose, right mouth corner and left mouth corner.

```ts
import { align, template } from '@yaks/face'
import { equal } from '@yaks/testing'

let at = align(template.map(({ x, y }) => ({ x: x * 2, y: y * 2 })))
let { x, y } = at({ x: 10, y: 20 })
equal([Math.round(x), Math.round(y)], [20, 40])
```

## Importing a folder of photos

`@yaks/face/recipe` is the photo import as [workflow](../workflow) rows.
`importPhoto(eid, authorized?)` queues an uploaded blob, and recognition is
asked for only when `authorized` is true.

```ts
import { importPhoto, photoGroup } from '@yaks/face/recipe'
import { equal } from '@yaks/testing'

equal(importPhoto('p1', true), {
  entity: { eid: 'p1' },
  face_import: { authorized: true },
})
equal(photoGroup(false), 'crop-photos')
```

In a page, `bindFaceImport` from `@yaks/face/import` installs the workflow,
uploads a folder of photos and lists unconfirmed faces for review in
[@yaks/ux](../ux)'s face tagger. The workflow scans and crops a photo in one
call. The JPEGs share a storage object, and the file door serves each crop as a
separate resource. An authorized photo gets one indexing call.

## Hosting

A host lends the face tools a **face store**, the `FaceStore` type: its scoped
reads, blob store and inference. `@yaks/face/host` builds the parts that are the
same on every host. `recognition(consent, index, search)` opens the image index
only while consent holds, and refuses a vector kept after it changed.
`paid(fetch, consent, hold)` calls inference, holding a minute of `SECOND` on
the space's budget and settling at the seconds used; a busy answer releases the
hold. `forget(graph, index)` clears every vector when consent is withdrawn, and
`answer(query, graph, store)` is what a page asking for matches is sent.

`@yaks/face/service` serves the models over HTTP and `@yaks/face/admit` holds
its one inference slot. The service downloads the pinned,
[MIT-licensed YuNet weights][yunet] and checks their SHA-256 before loading
them.

`@yaks/face/store-faces` (`storeFaces`) runs an app's face work outside the
store that owes it, over that store's door. The store judges the caller and
keeps the vectors; the host lends the face store and its directory.
`@yaks/face/kept-faces` (`keptFaces`) is the store's side: it judges the caller,
holds the index and answers a page asking for matches.

## Cost and speed

The native process scanned the first 100 sorted JPEGs from [COCO128][coco] with
one warm-up image. The scan includes image decode, YuNet, and JPEG encoding for
all detections. It took 2.39 s wall time and 2.78 s CPU, with a 20 ms median and
34 ms p95. It produced 45 JPEGs totaling 287 KB. These small photos benchmark
the preview pass.

At [Cloudflare's published rates][containers], the measured CPU and a half-vCPU
runtime give about **$0.0009 in active container time per 1,000
photos**. At [R2 rates][r2], 450 portrait writes, one to two object reads
per photo, and a month of portrait storage add about **$0.0024–$0.0028**. These
are marginal estimates before included usage, cold starts, idle container time,
Worker and Durable Object charges. Large photos can run multiple tiles.

[yunet]: https://github.com/opencv/opencv_zoo/tree/47534e27c9851bb1128ccc0102f1145e27f23f98/models/face_detection_yunet
[coco]: https://docs.ultralytics.com/datasets/detect/coco128/
[containers]: https://developers.cloudflare.com/containers/platform/pricing/
[r2]: https://developers.cloudflare.com/r2/pricing/
