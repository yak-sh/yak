import { equal, test, throws } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { LASTS, opened, ran, storeIn } from './repl-rows.ts'
import { codeModeDoc } from './vocab.ts'

let vocab = loadVocab([codeModeDoc])

let kept = () => {
  let g = graph({ vocab, storage: ram(vocab) })
  return { g, store: storeIn(g) }
}
let person = mint()

test('a REPL is a row of the graph that keeps it, and each cell another', async () => {
  let { g, store } = kept()
  let app = mint()
  let repl = await opened(store, 'new', { person, app, now: 0 })
  equal((await g.read(whole(`.entity.eid=${repl}`)))[0].repl, {
    app,
    until: new Date(LASTS).toISOString(),
  })
  equal(await opened(store, repl, { person, now: 1000 }), repl)
  await ran(store, repl, 'return 1', { value: 1, calls: [], repl }, {
    person,
    now: 1000,
  })
  let [cell] = await g.read(whole(`.cell.repl=${repl}`))
  equal(cell.cell, {
    repl,
    script: 'return 1',
    answer: { value: 1, calls: [], repl },
  })
  equal(
    (await g.read(whole(`.entity.eid=${repl}`)))[0].repl,
    { app, until: new Date(1000 + LASTS).toISOString() },
  )
})

test('a REPL past its hour, or one never started, is refused with the way to start one', async () => {
  let { store } = kept()
  let repl = await opened(store, 'new', { person, now: 0 })
  await throws(
    () => opened(store, repl, { person, now: LASTS }),
    'start another with repl: "new"',
  )
  await throws(
    () => opened(store, mint(), { person, now: 0 }),
    'start one with repl: "new"',
  )
})

test("a cell keeps a large answer's receipts and error, not its value", async () => {
  let { g, store } = kept()
  let repl = await opened(store, 'new', { person, now: 0 })
  let value = 'x'.repeat(70_000)
  let answer = { value, calls: [], repl }
  await ran(store, repl, 'return big', answer, {
    person,
    now: 0,
  })
  let [cell] = await g.read(whole(`.cell.repl=${repl}`))
  equal((cell.cell as { answer: unknown }).answer, {
    value: null,
    calls: [],
    repl,
    unkept: JSON.stringify(answer).length,
  })
})
