import { effectDoc, effects as pool } from '@yaks/effects'
import { type Comp, graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { modelDoc } from '@yaks/model/vocab'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { tick, wakeDoc } from '@yaks/wake'
import { effects } from './effects.ts'
import { openrouterDoc } from './vocab.ts'

let vocab = loadVocab([modelDoc, effectDoc, wakeDoc, openrouterDoc])
let g = graph({ storage: ram(vocab), vocab })
let start = Date.parse('2026-12-28T12:00:00Z')
let time = clock(start)
let seen = 0
let down = false
let fetcher = () => {
  seen++
  if (down) return Promise.resolve(Response.json({ unavailable: true }))
  return Promise.resolve(Response.json({
    data: [{
      id: 'openai/gpt-6.2-sol',
      pricing: {
        prompt: '0.000002',
        completion: '0.00001',
        overrides: [{ min_prompt_tokens: 272_000, prompt: '0.000004' }],
      },
    }],
  }))
}
let fx = pool(vocab, {
  defer: true,
  write: { graph: g },
  clock: time,
  report: () => {},
})
g.use(fx)
fx.handle(effects({ fetch: fetcher }, { clock: time }))
let name = 'gpt-6.2-sol'
let eid = identityEid('model', [name])
await g.apply([{
  entity: { eid },
  model: { name },
  price: { input: 2, output: 10 },
}])

test('a hosted wake refreshes existing prices and keeps them through a listing failure', async () => {
  await fx.work(g, undefined, { passes: 1 })
  let fired = await tick(g, start)
  equal(fired.refused, [])
  equal(fired.fired.length, 1)
  await fx.work(g, undefined, { passes: 1 })
  let [row] = await g.get([eid])
  equal((row.price as Comp).long, { above: 272_000, input: 4 })
  equal(seen, 1)
  down = true
  await time.advance(86_400_000)
  await tick(g, time.now())
  await fx.work(g, undefined, { passes: 1 })
  equal(seen, 2)
  equal((await g.get([eid]))[0].price, row.price)
})
