// A ranked fifo queue starts its lowest-ranked run next, but never beside a
// run a worker still holds.
import { system } from '@yaks/fp'
import { type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { effectDoc } from './pool.ts'
import { effects, ranked } from './registry.ts'

let vocab = loadVocab([effectDoc, {
  $defs: {
    job: { component: true, properties: { rank: { type: 'number' } } },
    job_run: { effect: true, fifo: true, created: ['job'] },
  },
}])

test('a ranked queue never starts a run beside the one a worker holds', async () => {
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [effects(vocab, { owes: 'declared' })],
  })
  let seen: string[] = [], gate = Promise.withResolvers<void>()
  let held = Promise.withResolvers<void>()
  let worker = (owner: string) => {
    let fx = effects(vocab, {
      owner,
      defer: true,
      clock: system,
      write: (bs) => g.apply(bs, { trusted: true }),
    })
    return fx.handle({
      job_run: ranked(async (e) => {
        seen.push(e.entity.eid)
        if (e.entity.eid == 'slow') {
          held.resolve()
          await gate.promise
        }
      }, async (runs, tx) => {
        let jobs = await tx.get(
          runs.map((b) => String((b.effect as Comp).target)),
        )
        return jobs.map((b) => (b.job as Comp | undefined)?.rank as number)
      }),
    })
  }
  let [one, two] = [worker('one'), worker('two')]
  await g.apply([{ entity: { eid: 'slow' }, job: { rank: 5 } }])
  let going = one.work(g, undefined, 1)
  await held.promise
  await g.apply([
    { entity: { eid: 'later' }, job: { rank: 3 } },
    { entity: { eid: 'urgent' }, job: { rank: 1 } },
  ])
  await two.work(g, undefined, 1)
  equal(seen, ['slow'])
  gate.resolve()
  await going
  for (let i = 0; i < 2; i++) await two.work(g, undefined, 1)
  equal(seen, ['slow', 'urgent', 'later'])
})
