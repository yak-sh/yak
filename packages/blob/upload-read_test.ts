import { equal, test, throws } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { addressOf } from './artifact.ts'
import { memoryBucket } from './memory.ts'
import { bucketObjects } from './object.ts'
import { uploadBytes, type UploadsAt } from './upload-read.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, type: 'object', properties: {} },
    attachment: {
      component: true,
      type: 'object',
      properties: {
        blob: { type: 'string', ref: 'entity' },
        artifact: { type: 'string', ref: 'entity' },
        mime: { type: 'string' },
        name: { type: 'string' },
      },
    },
  },
})
let bytes = new TextEncoder().encode('Zoë, 1890')
let sha = await addressOf(bytes)
let use = 'a'.repeat(64)
let unnamed = new TextEncoder().encode('named by no row')
let hidden = await addressOf(unnamed)
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([{
  entity: { eid: use },
  attachment: { blob: sha, mime: 'text/plain', name: 'scan.txt' },
}])
let { bucket, held } = memoryBucket()
held.set('app/' + sha, bytes)
held.set('app/' + hidden, unnamed)
let at = {
  space: { slug: 'ada' },
  app: { slug: 'heritage' },
  graph: { query: async (line) => await g.read(line) },
  kept: () => ({ objects: bucketObjects(bucket), prefix: 'app/' }),
} as UploadsAt

test('an upload is read by the address of its bytes or the row naming it', async () => {
  equal(await uploadBytes(at, sha), bytes)
  equal(await uploadBytes(at, use), bytes)
})

test('bytes no row the caller reads names are missing', async () => {
  await throws(() => uploadBytes(at, hidden), 'keeps no upload')
  await throws(
    () =>
      uploadBytes({ ...at, graph: { query: () => Promise.resolve([]) } }, sha),
    'keeps no upload',
  )
})

test('an id that cannot be one is refused', async () => {
  await throws(() => uploadBytes(at, '../secret'), 'is not an attachment id')
})
