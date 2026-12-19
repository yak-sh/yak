// A passive chat stopped in the middle of a turn closes with one notice: its
// entries alone read as owing work, but its `session.ended` mark says stopped,
// and the notice reads both, as its status does.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { mem } from '../sqlite/testing.ts'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { kernelDoc } from '@yaks/kernel'
import { sessionDoc } from './comp.ts'
import { sessionDerived } from './status.ts'
import { deliverChild } from './children.ts'

let vocab = loadVocab([kernelDoc, provenanceDoc, sessionDoc, toolsDoc])
let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
s.install()
let g = graph({ storage: s, vocab })
await g.apply([
  { entity: { eid: 'top' }, session: { id: 'top' } },
  {
    entity: { eid: 'chat' },
    session: { id: 'chat', ended: true },
    spawned: { parent: 'top', notice: true, quiet: 0 },
  },
  {
    entity: { eid: 'chat:1' },
    entry: { session: 'chat', seq: 1 },
    content: { body: 'Look into it.' },
  },
  {
    entity: { eid: 'chat:2' },
    entry: { session: 'chat', seq: 2 },
    call: { name: 'graph_query', id: 'c', args: {} },
  },
], { trusted: true })

test('a stopped chat closes once instead of waking its host again', async () => {
  let next = await deliverChild(g, 'chat', Date.now())
  assertEquals(next, undefined)
  let [row] = await g.get(['chat'], ['completed'])
  assert(row?.completed)
  let notices = await g.read(
    '.delivery&.entry.session=top&.fields=delivery',
  )
  assertEquals(
    notices.map((b) => (b.delivery as { outcome: string }).outcome),
    [
      'stopped',
    ],
  )
})
