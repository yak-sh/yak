// Which files' pages a store keeps: those its host reads (./graph.ts).
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/platform/app-vocab'
import { ram } from '@yaks/ram'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { type Converter, pageBundle } from './document-index.ts'
import { plugins } from './graph.ts'

let vocab = loadVocab([metaDoc, kernelDoc])

let kept = async (converter?: Converter) => {
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: plugins({ vocab }, { converter }),
  })
  let document = crypto.randomUUID(), blob = 'a'.repeat(64)
  await g.apply([
    { entity: { eid: blob }, blob: { bytes: 10 } },
    {
      entity: { eid: document },
      attachment: { blob, mime: 'image/png', name: 'a.png' },
    },
  ], { trusted: true })
  await g.apply([
    pageBundle(document, blob, { page: 1, location: 'Document', text: 'tart' }),
  ], { trusted: true })
  return (await g.read('.document_page&*')).length
}

test('a picture’s page is kept only by a host that reads pictures', async () => {
  let seeing = Object.assign(() => ({}) as never, { pictures: true })
  equal([await kept(), await kept(seeing)], [0, 1])
})
