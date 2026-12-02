import { assertEquals } from '@std/assert'
import {
  mediaFile,
  mediaKey,
  swapMedia,
  swappedPhotos,
  uploadedFile,
} from './media-file.js'
import { coarseJpeg, lowResolution } from '../website-admin/photo-quality.js'
import { picture } from './event-data.js'

let old = 'a'.repeat(64)
let next = 'b'.repeat(64)
let firstUse = crypto.randomUUID()
let secondUse = crypto.randomUUID()

Deno.test('a new upload supplies the gallery thumbnail and event photo', () => {
  let file = uploadedFile({ eid: next, attachment: secondUse }, true)
  assertEquals(file.thumb, 'api/blob/' + next + '/' + secondUse + '?width=360')
  assertEquals(
    picture({
      lovedfirst_media: { ...file, kind: 'Photo', caption: 'Caption' },
    }),
    { src: file.asset, alt: '', caption: 'Caption' },
  )
  assertEquals(
    mediaKey({ ...file, admin_blob: old }),
    'admin:' + old,
  )
})

Deno.test('News keeps order and provenance when a photo has multiple uses', () => {
  let kept = { blob: 'c'.repeat(64), source: 'keep' }
  let photos = [
    { blob: old, source: 'first' },
    kept,
    { blob: old + '/' + firstUse, source: 'last' },
  ]
  assertEquals(
    swappedPhotos(photos, old, next + '/' + secondUse),
    [
      { blob: next + '/' + secondUse, source: 'first' },
      kept,
      { blob: next + '/' + secondUse, source: 'last' },
    ],
  )
})

Deno.test('every responsive page URL follows a swap and retains its width', async () => {
  let eid = crypto.randomUUID()
  let request = (width: number) =>
    new Request(
      'https://site.test/website/media-file/' + eid + '/' + old + '/' +
        firstUse + '?width=' + width,
    )
  let env = (rows: unknown[]) => ({
    APP: {
      fetch: (path: string) => {
        assertEquals(
          new URLSearchParams(path.split('?')[1]).get('q')?.includes(eid),
          true,
        )
        return Response.json(rows)
      },
    },
  })
  let fallback = await mediaFile(request(360), env([]))
  assertEquals(
    fallback?.headers.get('location'),
    '/website/api/blob/' + old + '/' + firstUse + '?width=360',
  )
  let replaced = await mediaFile(
    request(960),
    env([{
      lovedfirst_media: uploadedFile(
        { eid: next, attachment: secondUse },
        true,
      ),
      lovedfirst_media_file: { page_source: old },
    }]),
  )
  assertEquals(
    replaced?.headers.get('location'),
    '/website/api/blob/' + next + '/' + secondUse + '?width=960',
  )
  assertEquals(replaced?.headers.get('cache-control'), 'no-store')
})

Deno.test('compression hints use frame size, bytes and JPEG quantization', () => {
  let jpeg = (step: number) =>
    new Uint8Array([255, 216, 255, 219, 0, 67, 0, ...Array(64).fill(step)])
  let large = { w: 2400, h: 1600 }
  assertEquals(lowResolution({ w: 640, h: 480 }, 150_000), true)
  assertEquals(lowResolution(large, 120_000), true)
  assertEquals(lowResolution(large, 1_200_000, coarseJpeg(jpeg(90))), true)
  assertEquals(lowResolution(large, 1_200_000, coarseJpeg(jpeg(20))), false)
  assertEquals(coarseJpeg(jpeg(90).subarray(0, 22)), false)
})

Deno.test('a replacement moves the media pointer, News and face tags in one write', async () => {
  let id = crypto.randomUUID()
  let post = crypto.randomUUID()
  let face = crypto.randomUUID()
  let previous = uploadedFile({ eid: old, attachment: firstUse }, true)
  let file = uploadedFile({ eid: next, attachment: secondUse }, true)
  let media = {
    entity: { eid: id },
    lovedfirst_media: { ...previous, caption: 'Keep', position: 12 },
  }
  let writes: Record<string, unknown>[][] = []
  await swapMedia(
    {
      mint: crypto.randomUUID.bind(crypto),
      token: (value: unknown) => value ?? null,
      query: (q: string) =>
        q.startsWith('.lovedfirst_media')
          ? [media]
          : q.startsWith('.face')
          ? [{ entity: { eid: face }, face: { photo: old } }]
          : [{
            entity: { eid: post },
            website_news: { media: [{ blob: old, alt: 'Keep' }] },
          }],
      apply: (rows: Record<string, unknown>[]) => writes.push(rows),
    },
    media,
    file,
    false,
  )
  assertEquals(writes.length, 1)
  let [item, news, tag] = writes[0]
  assertEquals(item.lovedfirst_media, {
    ...file,
    admin_blob: null,
    blob_hash: null,
  })
  let history = item.lovedfirst_media_file as { trash: { asset: string }[] }
  assertEquals(history.trash[0].asset, previous.asset)
  assertEquals(news.website_news, { media: [{ blob: next, alt: 'Keep' }] })
  assertEquals(tag.face, { photo: next })
  assertEquals(tag.$was, { face: { photo: old } })
})
