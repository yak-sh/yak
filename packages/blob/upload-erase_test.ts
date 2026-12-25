import { type Bundle, graph } from '@yaks/graph'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { bucketObjects } from './mod.ts'
import { memoryBucket } from './memory.ts'
import { equal, test } from '@yaks/testing'
import { dropUploads, erase } from './upload-erase.ts'
import { sizeKey } from './blob-images.ts'
import { posterKey } from './blob-posters.ts'

let A = 'a'.repeat(64), B = 'b'.repeat(64)

let upload = (sha: string, use: string): Bundle[] => [
  { entity: { eid: sha }, blob: { bytes: 4 } },
  { entity: { eid: use }, attachment: { blob: sha, mime: 'image/png' } },
]

// The two rows an app's upload makes, as far as erasing reads them.
let uploaded = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { eid: { type: 'string' } },
    },
    blob: {
      component: true,
      type: 'object',
      properties: { bytes: { type: 'number' } },
    },
    attachment: {
      component: true,
      type: 'object',
      properties: {
        blob: { type: 'string', ref: 'entity', death: 'cascade' },
        mime: { type: 'string' },
      },
    },
  },
}

// An app's store with two photos, `A` used twice and `B` once, and a row of
// the app's own that stays.
let album = async () => {
  let note = { component: true, type: 'object', properties: {} }
  let vocab = loadVocab([metaDoc, uploaded, { $defs: { note } }])
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply([
    ...upload(A, 'use-a'),
    { entity: { eid: 'use-a2' }, attachment: { blob: A, mime: 'image/png' } },
    ...upload(B, 'use-b'),
    { entity: { eid: 'note' }, note: {} },
  ], { trusted: true })
  let write = (bundles: Bundle[]) => g.apply(bundles, { trusted: true })
  let trashed = async (eid: string) => (await g.storage.trash!([eid])).length
  return { g, write, trashed }
}

test('erasing an upload deletes it and every use of it, with no copy left', async () => {
  let { g, write, trashed } = await album()
  let out = await erase(g, [A], write)
  equal(out.uploads, [A])
  equal(out.erased.toSorted(), [A, 'use-a', 'use-a2'])
  equal((await g.read('.attachment')).map((b) => b.entity.eid), ['use-b'])
  equal([await trashed(A), await trashed('use-a')], [0, 0])
})

test('erasing an upload already in the trash takes it out for good', async () => {
  let { g, write, trashed } = await album()
  await write([{ entity: { eid: B }, $delete: true }])
  equal(await trashed('use-b'), 1)
  let out = await erase(g, [B], write)
  equal(out.uploads, [B])
  equal(out.erased.toSorted(), [B, 'use-b'])
  equal([await trashed(B), await trashed('use-b')], [0, 0])
})

test('an erase cut off while its bytes are dropped finishes when it is retried', async () => {
  let { g, write, trashed } = await album()
  let cut = await erase(g, [A], write, () => {
    throw new Error('restarted')
  }).catch((e) => e.message)
  equal(cut, 'restarted')
  let dropped: string[][] = []
  let out = await erase(g, [A], write, (shas) => (dropped.push(shas), 4))
  equal(dropped, [[A]])
  equal([out.uploads, out.files, out.bytes], [[A], 1, 4])
  equal(out.erased.toSorted(), [A, 'use-a', 'use-a2'])
  equal([await trashed(A), await trashed('use-a')], [0, 0])
})

test('erasing a row of the app’s own erases it and frees no bytes', async () => {
  let { g, write, trashed } = await album()
  equal(await erase(g, ['note'], write), {
    erased: ['note'],
    uploads: [],
    files: 0,
    bytes: 0,
  })
  equal([(await g.read('.note')).length, await trashed('note')], [0, 0])
})

test('dropping an upload removes its bytes, sizes and poster, once', async () => {
  let objects = bucketObjects(memoryBucket().bucket)
  let at = 'ada/photos/'
  let put = (key: string, n: number) => objects.put(key, new Uint8Array(n))
  await put(at + A, 100)
  await put(sizeKey(at, A, 640), 10)
  await put(posterKey(at, A), 5)
  await put(posterKey(at, A) + '/frame.jpg', 7)
  await put(at + B, 50)
  equal(await dropUploads(objects, at, [A]), 122)
  equal(await objects.list(at), [at + B])
  equal(await dropUploads(objects, at, [A]), 0)
})
