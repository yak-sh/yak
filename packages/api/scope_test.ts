// A reader's visibility holds on every push, not only on a subscription's
// first answer, whether a plugin scopes the reader or the door passes it.
import { equal, test, until } from '@yaks/testing'
import { graph, type ReadOpts, transient } from '@yaks/graph'
import { and, eq } from '@yaks/query/core'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { subscriptions } from './subs.ts'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      properties: { by: { type: 'string' }, text: { type: 'string' } },
    },
  },
})
let mine = (by: unknown) => ({ entity: and(eq('note.by', String(by))) })

let made = async (scoped: boolean, query: string | true) => {
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: scoped
      ? [{
        name: 'mine',
        scope: ({ opts }) => opts.person ? mine(opts.person) : undefined,
      }]
      : [],
  })
  let subs = subscriptions(g), sent: string[] = []
  let opts: ReadOpts = scoped ? { person: 'ada' } : { visibility: mine('ada') }
  await subs.open((f) => void sent.push(JSON.stringify(f)), 'n', query, opts)
  let write = (eid: string, by: string, text: string) =>
    g.apply([{ entity: { eid }, note: { by, text } }])
  return { g, sent, write }
}

let queries: (string | true)[] = [
  '.note',
  '.note .order=note.text .limit=5',
  true,
]
for (let scoped of [true, false]) {
  for (let query of queries) {
    let { sent, write } = await made(scoped, query)
    let how = scoped ? 'a plugin’s scope' : 'a door’s visibility'
    test(`${how} holds on the pushes of ${query === true ? 'a raw feed' : query}`, async () => {
      await write('b', 'bea', 'for bea')
      await write('a', 'ada', 'for ada')
      await until(() => sent.join().includes('for ada'))
      equal(sent.join().includes('for bea'), false)
    })
  }
}

let given = await made(true, '.note')
test('a row given to someone else leaves its reader’s answer', async () => {
  await given.write('a', 'ada', 'for ada')
  await until(() => given.sent.join().includes('for ada'))
  await given.write('a', 'bea', 'now for bea')
  await until(() => given.sent.join().includes('"gone":["a"]'))
  equal(given.sent.join().includes('now for bea'), false)
})

for (let scoped of [true, false]) {
  let { g, sent, write } = await made(scoped, true)
  await write('b', 'bea', '')
  await write('a', 'ada', '')
  let how = scoped ? 'a plugin’s scope' : 'a door’s visibility'
  test(`${how} holds on text as it is written`, async () => {
    let type = (entity: string, text: string) =>
      transient(g).receive({
        id: entity,
        entity,
        component: 'note',
        property: 'text',
        seq: 0,
        op: 'begin',
        text,
      })
    type('b', 'typed by bea')
    type('a', 'typed by ada')
    await until(() => sent.join().includes('typed by ada'))
    equal(sent.join().includes('typed by bea'), false)
  })
}
