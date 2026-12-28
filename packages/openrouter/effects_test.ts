import { doors, effectDoc, effects as pool } from '@yaks/effects'
import { remote, worker } from '@yaks/effects/work'
import { type Comp, graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { identityEid } from '@yaks/graph/identity'
import { modelDoc } from '@yaks/model/vocab'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { stringify } from '@yaks/vocab/wire'
import { tick, wakeDoc } from '@yaks/wake'
import { durable } from '../durable-object/testing.ts'
import { storage } from '../durable-object/store.ts'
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

// The object's transaction commits when its body returns, so the seed has to be
// written inside it. Each new model owes a seed, run by the store's own pool or
// by a worker that reaches it over a wire.
for (let hosted of [false, true]) {
  test(
    `overlapping seeds install one wake in a Durable Object, ${
      hosted ? 'from a worker' : 'in its pool'
    }`,
    async () => {
      using db = durable()
      let told: string[] = []
      let report = (e: unknown) => void told.push(String(e))
      let s = storage(db, vocab, { report })
      s.install()
      let g = graph({ storage: s, vocab })
      let time = clock(start)
      let fx = pool(vocab, {
        defer: true,
        owes: 'declared',
        write: { graph: g },
        clock: time,
        report,
      })
      g.use(fx)
      let handlers = effects({ fetch: fetcher }, { clock: time })
      if (!hosted) fx.handle(handlers)
      await g.apply([name, 'gpt-6-luna'].map((name) => ({
        entity: { eid: identityEid('model', [name]) },
        model: { name },
      })))
      if (hosted) {
        let served = doors(() => fx)
        let store = remote(async (path, init) => {
          let request = new Request(`http://store${path}`, init)
          let url = new URL(request.url)
          try {
            return url.pathname == '/query'
              ? new Response(
                stringify(await g.read(whole(url.searchParams.get('q')!))),
              )
              : await served[url.pathname](request, g)
          } catch (e) {
            let { name, message, ...rest } = e as Error
            return Response.json({ ...rest, error: name, message }, {
              status: e instanceof Stale ? 409 : 500,
            })
          }
        }, { vocab })
        let { model_prices_seed } = handlers
        let took = await worker(store, { model_prices_seed }, {
          clock: time,
          report,
        }).work()
        equal(took, 2)
      } else await fx.work(g, undefined, { passes: 1 })
      equal(told, [])
      equal((await g.read('.price_refresh&.wake')).length, 1)
      equal((await g.read('.effect.handler=model_prices_seed')).length, 0)
    },
  )
}
