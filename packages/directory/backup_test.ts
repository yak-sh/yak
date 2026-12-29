// What a backup of the platform keeps of its buckets, and what it says is lost.
import { filesOf, settledOf } from '@yaks/backup/bucket'
import { memoryBucket } from '@yaks/blob/memory'
import type { Sandboxes } from '@yaks/sandbox/cloudflare'
import { equal, test } from '@yaks/testing'
import { fileEntries, type Naming } from './backup.ts'
import type { App, Space } from '@yaks/platform/directory-types'

let bench = '0'.repeat(64)
let sandboxes: Sandboxes = {
  idFromName: () => bench,
  get: () => {
    throw new Error('a backup wakes no container')
  },
}
let spaces = [
  { eid: 's', store: 'ada', trashed: null },
] as unknown as Space[]
let app = (eid: string, more: object = {}) => ({
  eid,
  space: 's',
  slug: eid,
  source: `ada/.releases/${eid}/v1`,
  files: `ada/.apps/${eid}`,
  trashed: null,
  ...more,
} as unknown as App)
let directory: Naming = {
  all: () => Promise.resolve(spaces),
  allApps: () =>
    Promise.resolve([
      app('notes'),
      app('cart'),
      app('erasing', { trashed: { erasing: '2026-01-01' } }),
    ]),
  pins: ({ eid }) =>
    Promise.resolve({ sources: [], shas: new Set(['shared', `v-${eid}`]) }),
  marks: () => Promise.resolve([{ sha: 'draft', was: null }]),
}

test('a backup keeps what people have and says which named files are lost', async () => {
  let kept = [
    'sha/shared',
    'sha/draft',
    'sha/v-notes',
    'ada/.apps/notes/blobs/photo',
    'ada/.releases/notes/v1.json',
    'ada/.releases/cart/v1.json',
    'ada/.declarations/notes/v1/1.json',
    'ada/.git/pack/head',
    'ada/.git/pack/archive/g/s/pack',
    'git/0011',
    '.model-receipts/notes/call',
  ]
  let left = [
    '.source-maps/yak/a.json.gz',
    '.platform-assets/_yak/x.js',
    'browse-replies/a/b',
    `eids/${bench}`,
    'staging/1.00000000-0000-0000-0000-000000000000',
    '.uploads/by-prefix/a/b',
  ]
  let blobs = memoryBucket(), receipts = memoryBucket()
  for (let key of [...kept, ...left]) await blobs.bucket.put(key, key)
  for (let name of ['1', '2']) {
    await blobs.bucket.put(`workbench/${bench}/${name}.tar.gz`, name)
    await blobs.bucket.put(`workbench/${bench}/${name}.json`, '{}')
  }
  let pending = ['artifacts/a', 'inference/r/c/request', 'inference/r/c/media']
  for (let key of pending) await receipts.bucket.put(key, key)

  let files: Record<string, string[]> = { workbenches: [] }
  let missing: unknown[] = []
  for await (
    let { metadata, open } of fileEntries({
      BLOBS: blobs.bucket,
      MODEL_RECEIPTS: receipts.bucket,
      WORKBENCH: sandboxes,
      directory,
      lent: {
        read: () =>
          Promise.resolve([
            { entity: { eid: 'l' }, lent: { to: 'ada', within: 's' } },
          ]),
      },
    })
  ) {
    let entry = { metadata, body: await open() }
    let settled = await settledOf(entry)
    if (settled) missing.push(...settled.missing)
    else if ((metadata as { workbench?: unknown })?.workbench) {
      files.workbenches.push(await new Response(entry.body).text())
    } else {
      for await (let { bucket, version, body } of filesOf(entry)) {
        equal(await new Response(body).text(), version.key)
        ;(files[bucket] ??= []).push(version.key)
      }
    }
  }
  equal(files.workbenches, ['2'])
  equal(files.blobs.sort(), kept.sort())
  equal(files['model-receipts'].sort(), pending.sort())
  equal(missing, [{ key: 'sha/v-cart', by: 'cart' }])
})
