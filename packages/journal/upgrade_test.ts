import { graph } from '@yaks/graph'
import { backed, ddl } from '@yaks/journal'
import { history, logFor, plugins } from '@yaks/journal/graph'
import { journalDoc } from '@yaks/journal/vocab'
import { whole } from '@yaks/query'
import { tally } from '@yaks/sql'
import { storage } from '@yaks/sqlite'
import { requirements } from '@yaks/sqlite/meta'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { mem } from '../sqlite/testing.ts'
import { journalUpgrade } from './upgrade.ts'

let vocab = loadVocab([journalDoc, {
  $defs: {
    page: {
      component: true,
      properties: {
        title: { type: 'string' },
        bytes: { type: 'string', contentEncoding: 'base64' },
      },
    },
  },
}])
let driver = mem()
let older = { feed: false }
let newer = { versions: true, feed: false }
let open = (options: typeof older | typeof newer) => {
  let store = storage(driver, vocab, {
    backed: backed(vocab),
    history: history(options),
  })
  store.install()
  let g = graph({
    storage: store,
    vocab,
    plugins: plugins({ storage: store, vocab }, options),
  })
  return { g, log: logFor({ storage: store, vocab }) }
}
for (let s of ddl(vocab)) driver.query(s)
let legacy = open(older)
let bytes = Uint8Array.of(0, 255, 128)
await legacy.g.apply([{
  entity: { eid: 'lived' },
  page: { title: 'First', bytes },
}])
await legacy.g.apply([{ entity: { eid: 'lived' }, page: { title: 'Second' } }])
await legacy.g.apply([{ entity: { eid: 'lived' }, $delete: true }])

let attribution = (held: typeof legacy) =>
  held.g.read(
    whole('._change.target=lived .fields=_change.component,_change.tx'),
  )
let was = await attribution(legacy)
let fields = tally(driver, 'journal_field')

test('a stopped legacy graph migrates its changes and graves without discarding the source', async () => {
  ok(fields > 0)
  let source = { driver, vocab, derived: {}, history: history(newer)! }
  equal(await journalUpgrade(source, { limit: 1 }), true)
  equal(await journalUpgrade(source, { limit: 1 }), false)
  equal(requirements(driver), ['@yaks/journal', '@yaks/journal#versions'])
  let now = open(newer)
  equal(await attribution(now), was)
  let values = () =>
    now.log.entries('lived').toReversed().flatMap((e) =>
      e.patches.map((p) => p.value)
    )
  equal(values(), [{ title: 'First', bytes }, { title: 'Second' }, null])
  equal((await now.g.get(['lived']))[0].tombstone != null, true)
  await now.g.apply([{ entity: { eid: 'lived' }, page: { title: 'Third' } }])
  equal(values().at(-1), { title: 'Third' })
  equal(tally(driver, 'journal_field'), fields)
})
