import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { effectDoc, effects } from './mod.ts'

let vocab = loadVocab([effectDoc, {
  $defs: {
    reindex: {
      effect: true,
      priority: 1,
      created: ['archive'],
      resource: { key: 'archive', slots: 1 },
    },
    sweep: { effect: true, created: ['archive'], priority: 2 },
    refresh: { effect: true, created: ['post'] },
    notify: { effect: true, created: ['post'] },
    archive: { component: true },
    post: { component: true },
  },
}])

let queued = async (max: number) => {
  let seen: string[] = []
  let fx = effects(vocab, { max, clock: clock(), page: max }).handle({
    reindex: () => seen.push('archive'),
    refresh: (_, _tx, _write, run) => {
      seen.push('refresh')
      return run!.defer!(1000)
    },
    notify: () => seen.push('notify'),
  })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  await g.apply([
    { entity: { eid: 'old' }, archive: {} },
    { entity: { eid: 'new' }, post: {} },
  ])
  for (let n = 0; n < 3; n++) await fx.work(g, undefined, 1)
  await fx.stop()
  return seen
}
for (let max of [1, 3]) {
  let seen = await queued(max)
  test(`ready work precedes a backfill even across pages, deferred work yields (max ${max})`, () => {
    equal(seen, ['refresh', 'notify', 'archive'])
  })
}

let seen: string[] = []
let fx = effects(vocab, { max: 1 }).handle({
  refresh: () => seen.push('post'),
  sweep: () => seen.push('archive'),
})
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
await fx.work(g, undefined, 1)
await g.apply([{ entity: { eid: 'new' }, archive: {}, post: {} }])
await fx.idle()
await fx.stop()
test('a worker can still start a top priority run in the committing process', () => {
  equal(seen, ['post'])
})
