// What a restore leaves out of the platform's buckets, for what was erased
// after the backup's cut.
import type { SourceEntry } from '@yaks/backup'
import { bucketEntries, SMALL } from '@yaks/backup/bucket'
import { type Address, omitting } from '@yaks/backup/exclusions'
import { memoryBucket } from '@yaks/blob/memory'
import { erasedUpload } from '@yaks/blob/upload-erase'
import { equal, test } from '@yaks/testing'
import {
  type Placing,
  platformBuckets,
  platformFileFilter,
  restoredFiles,
} from './backup.ts'
import type { App, Space } from '@yaks/platform/directory-types'

let photo = 'a'.repeat(64), other = 'b'.repeat(64)
let app = (eid: string, more: object = {}) => ({
  eid,
  space: 'ada-space',
  slug: eid,
  source: `ada/.releases/${eid}/v1`,
  files: `ada/.apps/${eid}`,
  trashed: null,
  ...more,
} as unknown as App)
let directory: Placing = {
  all: () =>
    Promise.resolve(
      [{ eid: 'ada-space', store: 'ada' }, { eid: 'zed-space', store: 'zed' }]
        .map((s) => ({ ...s, trashed: null })) as unknown as Space[],
    ),
  allApps: () =>
    Promise.resolve([
      app('notes'),
      app('cart'),
      // An old app whose folder is its slug, its uploads from a visit.
      app('old', { files: null, blobs: '.visits/v0/blobs/' }),
      app('zoo', {
        space: 'zed-space',
        files: 'zed/.apps/zoo',
        source: 'zed/.releases/zoo/v1',
      }),
    ]),
  pins: ({ eid }) =>
    Promise.resolve({ sources: [], shas: new Set(['both', `row-${eid}`]) }),
  marks: ({ eid }) => Promise.resolve([{ sha: `draft-${eid}`, was: null }]),
  visits: (only) =>
    Promise.resolve(
      'app' in only
        ? only.app == 'cart' ? [{ visit: { blobs: '.visits/v1/blobs/' } }] : []
        : [{ visit: { blobs: '.visits/v2/blobs/' } }],
    ),
}

let index = (...shas: string[]) =>
  JSON.stringify(
    Object.fromEntries(
      shas.map((sha) => [sha, { key: '', sha, asset: { sha: `${sha}-made` } }]),
    ),
  )
let files: Record<string, string> = {
  'ada/.apps/notes/index.html': 'n',
  [`ada/.apps/notes/blobs/${photo}`]: 'p',
  [`ada/.apps/notes/blobs/.sizes/v1/${photo}/w.webp`]: 'p',
  [`ada/.apps/notes/blobs/.posters/v1/${photo}/frame.jpg`]: 'p',
  [`ada/.apps/notes/blobs/${other}`]: 'o',
  'ada/.apps/cart/big': 'x'.repeat(SMALL + 1),
  [`ada/.apps/cart/blobs/${photo}`]: 'p',
  'ada/.releases/cart/v1.json': index('in-cart', 'in-zoo'),
  'ada/.releases/notes/v1.json': index('in-notes'),
  'ada/.declarations/cart/v1/1.json': '{}',
  'ada/.git/pack/head': 'g',
  'ada/old/index.html': 'o',
  'ada/loose': 'l',
  '.model-receipts/cart/call': 'r',
  '.visits/v0/blobs/f': 'v',
  '.visits/v1/blobs/f': 'v',
  '.visits/v2/blobs/f': 'v',
  // Listed after the shared files its index names.
  'zed/.releases/zoo/v1.json': index('in-zoo'),
  'zed/.apps/zoo/index.html': 'z',
  // Born after the directory was copied.
  'zed/.apps/late/index.html': 'z',
}
for (
  let sha of ['both', 'row-cart', 'draft-cart', 'in-cart', 'in-zoo', 'in-notes']
) files[`sha/${sha}`] = sha
let receipts = [
  'inference/apps/cart/r/c/artifacts/a',
  'inference/apps/cart/r/c/media',
  'inference/apps/cart/r/c/request',
  'inference/apps/notes/r/d/artifacts/a',
  'inference/apps/notes/r/d/request',
]

let blobs = memoryBucket(), models = memoryBucket()
for (let [key, text] of Object.entries(files)) await blobs.bucket.put(key, text)
for (let key of receipts) await models.bucket.put(key, '{}')
let night = async () => {
  let entries: SourceEntry[] = []
  for (
    let bucket of platformBuckets({
      BLOBS: blobs.bucket,
      MODEL_RECEIPTS: models.bucket,
      directory: { ...directory, allApps: () => Promise.resolve([]) },
    })
  ) for await (let entry of bucketEntries(bucket)) entries.push(entry)
  return entries
}
let backup = await night()

// What is missing after a restore, and that every entry was read to its end.
let left = async (
  addresses: Address[],
  held: string[] = [],
) => {
  let filter = await platformFileFilter(directory, {
    addresses,
    omits: omitting(addresses),
  })
  let back = new Set<string>()
  for (let { metadata, open } of backup) {
    if ((metadata as { settled?: boolean }).settled) continue
    let ended = false
    let body = (await open()).pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        flush: () => void (ended = true),
      }),
    )
    for await (let file of restoredFiles({ metadata, body }, filter)) {
      let text = await new Response(file.body).text()
      if (file.bucket == 'blobs') equal(text, files[file.version.key])
      back.add(file.version.key)
    }
    equal(ended, true)
  }
  let content = await filter.content(() => Promise.resolve(new Set(held)))
  for (let key of content) back.delete(key)
  return [...Object.keys(files), ...receipts].filter((key) => !back.has(key))
    .sort()
}

let CART = [
  '.model-receipts/cart/call',
  '.visits/v1/blobs/f',
  'ada/.apps/cart/big',
  `ada/.apps/cart/blobs/${photo}`,
  'ada/.declarations/cart/v1/1.json',
  'ada/.releases/cart/v1.json',
  'inference/apps/cart/r/c/artifacts/a',
  'inference/apps/cart/r/c/media',
  'inference/apps/cart/r/c/request',
  'sha/draft-cart',
  'sha/in-cart',
  'sha/row-cart',
]

test('an erased app takes its files, and the shared ones only it named', async () => {
  equal(await left([{ kind: 'app', id: 'cart' }]), CART)
})

test('shared bytes a Git history still reaches come back', async () => {
  equal(
    await left([{ kind: 'app', id: 'cart' }], ['in-cart', 'row-cart']),
    CART.filter((key) => !/^sha\/(in|row)/.test(key)),
  )
})

test('an erased upload goes with its sizes and posters, from its own app alone', async () => {
  equal(
    await left([{ kind: 'upload', id: erasedUpload('notes', photo) }]),
    [
      `ada/.apps/notes/blobs/.posters/v1/${photo}/frame.jpg`,
      `ada/.apps/notes/blobs/.sizes/v1/${photo}/w.webp`,
      `ada/.apps/notes/blobs/${photo}`,
    ],
  )
})

test('an app that moved out of an erased space keeps its files', async () => {
  equal(
    await left(
      ['cart', 'old'].map((id) => ({ kind: 'app', id })).concat({
        kind: 'space',
        id: 'ada-space',
      }),
    ),
    [
      ...CART,
      '.visits/v0/blobs/f',
      'ada/.git/pack/head',
      'ada/loose',
      'ada/old/index.html',
    ].sort(),
  )
})

test("an erased person's visits go, and an address nothing has is harmless", async () => {
  equal(
    await left([
      { kind: 'person', id: 'bo' },
      { kind: 'app', id: 'late' },
      { kind: 'app', id: 'gone' },
      { kind: 'space', id: 'gone' },
      { kind: 'upload', id: erasedUpload('gone', photo) },
      { kind: 'row', id: 'gone' },
    ]),
    ['.visits/v2/blobs/f', 'zed/.apps/late/index.html'],
  )
})

test('nothing erased leaves nothing out', async () => {
  equal(await left([]), [])
})

test('a pack made again after an erasure holds none of the erased bytes', async () => {
  let live = memoryBucket()
  let key = (name: string) => `ada/.apps/${name}`
  let texts = async () => {
    let out = ''
    for await (
      let { open } of bucketEntries({ name: 'blobs', bucket: live.bucket })
    ) out += await new Response(await open()).text()
    return out
  }
  await live.bucket.put(key('notes/a'), 'kept words')
  await live.bucket.put(key('cart/b'), 'erased words')
  equal((await texts()).includes('erased words'), true)
  await live.bucket.delete([key('cart/b')])
  let after = await texts()
  equal([after.includes('kept words'), after.includes('erased words')], [
    true,
    false,
  ])
})
