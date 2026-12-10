# @yaks/face

`face_detect` takes the SHA-256 eid returned by an app's `POST ./api/blob`. It
writes one `face{photo, box, score}` per detection, plus `portrait{artifact}`
for its JPEG crop. Retrieve the crop at `./api/blob/<artifact>`. The boxes and
landmarks are relative to the oriented photo's dimensions. The landmark order is
right eye, left eye, nose, right mouth corner and left mouth corner.

Pass `crop: false` to find faces without crops, and call `face_crop` with a face
eid to save its portrait later. Repeating a detection on the same bytes and
model finds the same entities. Face tools require an app editor. The photo limit
is 32 MiB, and a detection returns up to 100 faces.

`@yaks/face/recipe` is the photo import workflow as rows. In a page,
`bindFaceImport` from `@yaks/face/import` installs it, uploads a folder of
photos and lists unconfirmed faces for review in @yaks/ux's face tagger. The
workflow scans and crops a photo in one call. Each face row names its own JPEG
by address. The JPEGs share a storage object, and the file door serves each crop
as a separate resource. An authorized photo gets one indexing call.

The package supplies the YuNet descriptor, tensor decoding, tiling, suppression,
portrait geometry, and five-landmark alignment. The container downloads the
pinned, [MIT-licensed YuNet weights][yunet] and checks their SHA-256 before
loading them.

## A host's face store

A host lends face tools a `FaceStore` (`./photo`): its scoped reads, blob store
and inference. `@yaks/face/host` builds the parts that are the same on every
host. `recognition(consent, index, search)` opens the image index only while the
space's consent holds, and refuses a vector kept after it changed.
`paid(fetch, consent, hold)` calls inference, holding a minute of `SECOND` on
the space's budget and settling at the seconds used; a busy answer releases the
hold. `forget(graph, index)` clears every vector when consent is withdrawn, and
`answer(query, graph, store)` is what a page asking for matches is sent.

## Detection and crop timing

The native process on the development host scanned the first 100 sorted JPEGs
from [COCO128][coco] with one warm-up image. The scan includes image decode,
YuNet, and JPEG encoding for all detections. It took 2.39 s wall time and 2.78 s
CPU, with a 20 ms median and 34 ms p95. It produced 45 JPEGs totaling 287 KB.
These small photos benchmark the preview pass.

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
