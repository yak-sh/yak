import { detachedBindings } from '@yaks/connections/graph'
import { bindingEffects } from '@yaks/connections/effects'
import { effectDoc, effects } from '@yaks/effects'
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import words from './vocab/connection-binding.vocab.json' with { type: 'json' }

let string = { type: 'string' }
let mark = { component: true, properties: {} }
let vocab = loadVocab([effectDoc, words as VocabDoc, {
  $defs: {
    app: mark,
    connection: mark,
    failed: mark,
    limited: {
      component: true,
      properties: { calls: { type: 'array', items: string } },
    },
    secret: { component: true, properties: { value: string } },
    uses: {
      component: true,
      properties: {
        binding: string,
        direct: { type: 'boolean' },
        lender: string,
      },
    },
    edge: { component: true, properties: { from: string, to: string } },
  },
}])
let time = clock()
let storage = ram(vocab)
let failures: unknown[] = []
let g = graph({
  storage,
  vocab,
  plugins: [effects(vocab, { owes: 'declared' })],
})
let write = (rows: Bundle[]) => g.apply(rows, { trusted: true })
let connection = mint()
let apps = [mint(), mint()]
let calls: string[] = []
let work = (down?: string) =>
  effects(vocab, {
    singleOwner: true,
    clock: time,
    write,
    report: (e) => void failures.push(e),
  }).handle(bindingEffects((app) => {
    calls.push(app)
    return app == down ? Promise.reject(Error('offline')) : Promise.resolve()
  })).work(g, undefined, { passes: 1 })
await write([
  {
    entity: { eid: connection },
    connection: {},
    secret: { value: 'handle' },
    provisional: { note: 'saving' },
  },
  ...apps.flatMap((app) => [
    { entity: { eid: app }, app: {} },
    {
      entity: { eid: mint() },
      edge: { from: app, to: connection },
      uses: { binding: 'KEY' },
    },
  ]),
])
await work()
await work()
let linked = calls.splice(0)
await write([{ entity: { eid: connection }, provisional: null }])
test('a failed app update survives a worker restart and retries only the affected app', async () => {
  equal(linked.sort(), [...apps].sort())
  await work()
  await work(apps[0])
  equal(calls.splice(0).sort(), [...apps].sort())
  equal((await g.read('.connection_binding')).map((b) => b.entity.eid), [
    apps[0],
  ])
  equal(failures.map(String), ['Error: offline'])
  await time.advance(5000)
  await work()
  equal(calls, [apps[0]])
  equal(await g.read('.connection_binding'), [])
  // Limiting a connection, changing the limit and taking it off each change
  // what an app is handed.
  for (let limited of [{ calls: ['a'] }, { calls: ['b'] }, null]) {
    calls.splice(0)
    await write([{ entity: { eid: connection }, limited }])
    await work()
    await work()
    equal(calls.sort(), [...apps].sort())
  }
})

let removed = graph({
  storage: ram(vocab),
  vocab,
  plugins: [detachedBindings(), effects(vocab, { owes: 'declared' })],
})
let app = mint(),
  links = ['FIRST', 'SECOND'].map((binding) => ({
    entity: { eid: mint() },
    edge: { from: app, to: mint() },
    uses: { binding },
  }))
await removed.apply([{ entity: { eid: app }, app: {} }, ...links])
for (let { entity } of links) await removed.apply([{ entity, uses: null }])
test('two detached links keep both names until the running app receives them', async () => {
  let bindings: string[][] = []
  let fx = effects(vocab, {
    singleOwner: true,
    write: (rows) => removed.apply(rows, { trusted: true }),
  })
  fx.handle(bindingEffects((_app, gone) => {
    bindings.push(gone)
    return Promise.resolve()
  }))
  await fx.work(removed)
  equal(bindings, [['FIRST', 'SECOND']])
  equal(await removed.read('.connection_binding'), [])
})
