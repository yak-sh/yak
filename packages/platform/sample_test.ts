import { effectDoc, effects } from '@yaks/effects'
import type { Run } from '@yaks/effects/progress'
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { directoryDoc, servingDoc } from '../directory/directory-vocab.ts'
import { sampleEffects, sampleOrder, sampleProgress } from './visits.ts'

let vocab = loadVocab([
  pick(servingDoc, [
    'sample_request',
    'make_sample',
    'retired_sample',
    'clear_sample',
  ]),
  pick(directoryDoc, ['demo']),
  effectDoc,
])
let demo = { store: 'new', seed: 'seed', version: 2, release: '2' }
let fixture = async () => {
  let time = clock(), cleared: string[] = [], failures: unknown[] = []
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [effects(vocab, { owes: 'declared' })],
  })
  let entity = { eid: mint() }
  let write = (rows: Bundle[]) => g.apply(rows, { trusted: true })
  let read = async () => (await g.get([entity.eid]))[0]
  await write([{
    entity,
    demo: { ...demo, store: 'old' },
    ...sampleOrder({ person: 'author' }),
  }])
  let withdraw = () => write([{ entity, ...sampleOrder(null) }])
  let pass = async (prepare?: () => unknown) => {
    let worker = effects(vocab, {
      clock: time,
      singleOwner: true,
      write,
      report: (e) => void failures.push(e),
    })
    worker.handle(sampleEffects({
      current: async () => ({
        app: {
          access: 'private',
          published: { name: 'recipes', version: 2 },
          demo: (await read()).demo as typeof demo,
        },
      }),
      stage: async () => {
        await prepare?.()
        return demo
      },
      clear: (store) => {
        cleared.push(store)
        return Promise.resolve()
      },
    }))
    await worker.work(g, undefined, 1)
  }
  return { g, pass, withdraw, read, time, failures, cleared }
}

let retry = await fixture()
await retry.pass(() => Promise.reject(new Error('private response')))
let [waiting] = await retry.g.read('.effect.handler=make_sample')
let pending = await retry.read()
await retry.time.advance(5000)
await retry.pass()
await retry.pass()
test('a failed sample replacement keeps the prior sample until a new worker finishes it', async () => {
  equal(retry.failures.length, 1)
  equal(sampleProgress(waiting.effect as Run).state, 'retrying')
  equal((pending.demo as typeof demo).store, 'old')
  equal((await retry.read()).demo, demo)
  equal(retry.cleared, ['old'])
  equal(await retry.g.read('.sample_request|.retired_sample'), [])
})

let race = await fixture()
await race.pass(race.withdraw)
await race.pass()
test('withdrawing a sample during preparation prevents it reappearing', async () => {
  equal((await race.read()).demo, undefined)
  equal(race.cleared.sort(), ['new', 'old'])
  equal(race.failures, [])
})
