// When an upload is the one already serving.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { sameServing, sameUpload, uploadDigest } from './upload.ts'

test('sibling uploads use all bundled modules and configuration, not file order', () => {
  let bytes = (s: string) => new TextEncoder().encode(s)
  let first = uploadDigest('prod', {
    'index.js': bytes('code'),
    'compiler.wasm': bytes('wasm'),
  })
  assertEquals(
    first,
    '78e269c07d9160015f4c535ac9e35fa92a746e16e6ec0b33c75b55597366fed4',
  )
  assertEquals(
    uploadDigest('prod', {
      'compiler.wasm': bytes('wasm'),
      'index.js': bytes('code'),
    }),
    first,
  )
  assert(
    uploadDigest('staging', {
      'index.js': bytes('code'),
      'compiler.wasm': bytes('wasm'),
    }) != first,
  )
  assert(
    uploadDigest('prod', {
      'index.js': bytes('code'),
      'compiler.wasm': bytes('new wasm'),
    }) != first,
  )
  assert(
    uploadDigest('prod', {
      'index.js': bytes('new catalog'),
      'compiler.wasm': bytes('wasm'),
    }) != first,
  )
  assert(
    uploadDigest('prod', {
      'renamed.js': bytes('code'),
      'compiler.wasm': bytes('wasm'),
    }) != first,
  )
})

test('only the fully serving sibling with matching upload inputs is reusable', () => {
  let deployment = (digest: string, created_on: string) => ({
    created_on,
    versions: [{ version_id: 'v', percentage: 100 }],
    annotations: { 'workers/message': `commit\ninputs:${digest}` },
  })
  let old = deployment('old', '2026-10-07T07:00:00Z')
  let now = deployment('new', '2026-10-07T08:00:00Z')
  assertEquals(sameUpload('new', [now, old]), true)
  assertEquals(sameUpload('new', [old, now]), true)
  assertEquals(sameUpload('old', [old, now]), false)
  assertEquals(sameUpload('new', null), false)
  assertEquals(sameUpload('new', [null]), false)
  assertEquals(
    sameUpload('new', [{ ...now, created_on: 'not a date' }]),
    false,
  )
  assertEquals(sameUpload('new', []), false)
  assertEquals(sameUpload('new', [{ ...now, annotations: {} }]), false)
  assertEquals(
    sameUpload('new', [{
      ...now,
      versions: [{ version_id: 'v', percentage: 50 }, {
        version_id: 'v2',
        percentage: 50,
      }],
    }]),
    false,
  )
})

test('sibling identity reads are optional and an unreadable version means upload', async () => {
  let digest = 'a'.repeat(64)
  let message = 'commit\ninputs:' + digest
  let live = {
    created_on: '2026-10-10T16:00:00Z',
    versions: [{ version_id: 'v', percentage: 100 }],
    annotations: { 'workers/message': message.slice(0, 20) },
  }
  for (
    let version of [
      { id: 'v', annotations: { 'workers/message': message } },
      {
        id: 'v',
        annotations: { 'workers/message': 'commit\ninputs:' + 'b'.repeat(64) },
      },
      { id: 'other', annotations: { 'workers/message': message } },
      { id: 'v' },
      null,
      Error('read failed'),
    ]
  ) {
    let reads = 0
    assertEquals(
      await sameServing(digest, [live], (id) => {
        reads++
        assertEquals(id, 'v')
        return version instanceof Error
          ? Promise.reject(version)
          : Promise.resolve(version)
      }),
      !(version instanceof Error) &&
        version?.annotations?.['workers/message'] == message &&
        version?.id == 'v',
    )
    assertEquals(reads, 1)
  }
  for (
    let [deployments, expected] of [
      [[{ ...live, annotations: { 'workers/message': message } }], true],
      [[{
        ...live,
        annotations: { 'workers/message': 'commit\ninputs:' + 'b'.repeat(64) },
      }], false],
      [[{
        ...live,
        versions: [{ version_id: 'v', percentage: 50 }, {
          version_id: 'v2',
          percentage: 50,
        }],
      }], false],
      [null, false],
      [[], false],
    ] as const
  ) {
    assertEquals(
      await sameServing(digest, deployments, () => {
        throw Error('complete or unavailable deployments need no version read')
      }),
      expected,
    )
  }
})
