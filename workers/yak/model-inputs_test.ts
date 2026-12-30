import { assertRejects } from '@std/assert'
import { addressOf, gathered, objectBlobs } from '@yaks/blob'
import { uploading } from '@yaks/blob/browser'
import { png } from '@yaks/blob/png'
import { sha256 } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { referenceProbe } from '@yaks/selling/reference-probe'
import { equal, test } from '@yaks/testing'
import { blobPrefix, referencePrefix } from '@yaks/blob/blob-prefix'
import { app, space } from '../../packages/directory/testing.ts'
import type { Images } from './env.ts'
import { modelInputs, reread } from '@yaks/session/model-inputs'
import { privateImages } from '@yaks/session/private-model-images'
import { shownCost } from '@yaks/session/shown'

let context = { app: app(), space: space() }
let scope = blobPrefix(context.space, context.app)
let { bucket, artifacts, fetch } = referenceProbe(scope)
let upload = uploading(async (path, init) =>
  (await fetch('/pay/references/' + sha256('draft') + '/' + path, init)).json()
)
let photo = new Uint8Array(await png(1, 1, Uint8Array.of(0, 255, 0, 255)))
let { attachment } = await upload(new Blob([photo], { type: 'image/png' }), {
  parts: true,
})
let art = await png(1, 1, Uint8Array.of(255, 0, 0, 255))
let address = await addressOf(art)
await objectBlobs(bucket, scope).put(address, art)
artifacts.set(address, { address, media_type: 'image/png', size: art.length })
let compact = Uint8Array.from(
  atob('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='),
  (c) => c.charCodeAt(0),
)
let entries = [address, attachment].map((artifact) => ({
  entity: { eid: artifact },
  attachment: { artifact, audience: 'model' },
}))
let codec = (output = compact): Images => ({
  input: (stream) => ({
    transform() {
      return this
    },
    async output() {
      await gathered({ stream })
      return { response: () => new Response(output) }
    },
  }),
})
let read = (budget: number, approved = true, output = compact) => {
  let images = codec(output)
  let get = (ids: string[]) =>
    Promise.resolve(ids.map((eid) => ({
      entity: { eid },
      artifact: artifacts.get(eid)!,
    })))
  let model = Object.assign(() => Promise.reject(), {
    reads: { 'image/png': 1024, 'image/webp': 1024 },
  })
  if (approved) {
    privateImages({
      provider: identityEid('provider', ['openai']),
      model,
      name: 'vision',
    })
  }
  return modelInputs({
    scope: () => Promise.resolve(scope),
    graph: { get },
    blobs: bucket,
    images,
  }, budget)(entries, [], { session: 'proof', model, name: 'vision' })
}
let sent = async (budget: number) =>
  [...(await read(budget)).entries()].map(([id, [item]]) => [
    id,
    item.kind == 'image' && item.bytes,
    item.kind == 'image' && item.mediaType,
  ])
let whole = shownCost(photo.length), small = shownCost(compact.length)

test('a set past what a request can hold sends smaller copies of its largest images, in order', async () => {
  equal(await sent(whole + shownCost(art.length)), [
    [address, art, 'image/png'],
    [attachment, photo, 'image/png'],
  ])
  equal(await sent(whole + small), [
    [address, compact, 'image/webp'],
    [attachment, photo, 'image/png'],
  ])
  equal(await sent(2 * small), [
    [address, compact, 'image/webp'],
    [attachment, compact, 'image/webp'],
  ])
})

test('fitting a reference set still requires a private model and checks the result', async () => {
  await assertRejects(
    () => read(whole + small, false),
    Error,
    'private photo processing',
  )
  await assertRejects(() => read(2 * small - 1), Error, 'exceed')
  await assertRejects(
    () => read(whole + small, true, Uint8Array.of(1)),
    Error,
    'Unsupported',
  )
})

test('each input is read again from its source as it was sent, until its original is erased', async () => {
  let env = { BLOBS: bucket, IMAGES: codec() }
  let budgets = [whole + shownCost(art.length), whole + small, 2 * small]
  for (let budget of budgets) {
    for (let [, [item]] of await read(budget)) {
      if (item.kind != 'image') throw new Error('an image was sent')
      equal(await reread(env, scope, item.source!), item.bytes)
    }
  }
  let sources = [...(await read(2 * small)).values()].map(([item]) =>
    item.kind == 'image' ? item.source! : ''
  )
  let kept = await bucket.list({ prefix: '.references/' })
  await bucket.delete(kept.objects.map((o) => o.key))
  equal(await reread(env, scope, sources[0]), compact)
  await assertRejects(
    () => reread(env, scope, sources[1]),
    Error,
    'unavailable',
  )
})

test("a draft's model reads its own photos beside the app's shared artwork", async () => {
  let photos = referencePrefix(context.space, { ...context.app, branch: 7 })
  let draft = referenceProbe(photos)
  let { attachment } = await uploading(async (path, init) =>
    (await draft.fetch(
      '/pay/references/' + sha256('draft') + '/' + path,
      init,
    )).json()
  )(new Blob([photo], { type: 'image/png' }), { parts: true })
  await objectBlobs(draft.bucket, scope).put(address, art)
  let model = Object.assign(() => Promise.reject(), {
    reads: { 'image/png': 1024 },
  })
  privateImages({
    provider: identityEid('provider', ['openai']),
    model,
    name: 'vision',
  })
  let rows = [address, attachment].map((artifact) => ({
    entity: { eid: artifact },
    attachment: { artifact, audience: 'model' },
  }))
  let reading = (photos?: string) =>
    modelInputs({
      scope: () => Promise.resolve(scope),
      photos: () => Promise.resolve(photos),
      graph: {
        get: (ids: string[]) =>
          Promise.resolve(ids.map((eid) => ({
            entity: { eid },
            artifact: (draft.artifacts.get(eid) ?? artifacts.get(eid))!,
          }))),
      },
      blobs: draft.bucket,
    })(rows, [], { session: 'proof', model, name: 'vision' })
  equal(
    [...(await reading(photos)).values()].map(([item]) =>
      item.kind == 'image' && item.bytes
    ),
    [art, photo],
  )
  await assertRejects(() => reading(), Error, 'unavailable')
})
