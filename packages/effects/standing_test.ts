// A run owed for a queue of the store's own stands on one lasting entity, so
// owing it again adds no eid; one owed while it is under way is a fresh one.
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { added } from '@yaks/sqlite/meta'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { stringify } from '@yaks/vocab/wire'
import { doors } from './door.ts'
import { onceOwed } from './enqueue.ts'
import { standing } from './invocation.ts'
import { effects, type Handlers } from './registry.ts'
import { pooledBlog } from './testing.ts'
import { remote } from './work.ts'

let vocab = loadVocab([...pooledBlog.docs, {
  $defs: { drain: { effect: true, start: true } },
}])
let made = (handlers: Handlers = {}) => {
  let sql = open(':memory:')
  let kept = storage(sql, vocab)
  kept.install()
  let errors: unknown[] = []
  let fx = effects(vocab, {
    owes: 'declared',
    singleOwner: true,
    defer: true,
    write: (b) => g.apply(b, { trusted: true }),
    report: (e) => void errors.push(e),
  }).handle(handlers)
  let g = graph({ storage: kept, vocab, plugins: [fx] })
  // The eid the next run is owed on, or undefined where one still waits.
  let owe = async () => {
    let run = await onceOwed(g, 'drain')
    if (run) await g.apply([run], { trusted: true })
    return run?.entity.eid
  }
  let owed = async () =>
    (await g.read('.effect.handler=drain' as '.post')).length
  return { g, fx, errors, owe, owed, count: () => added(sql) }
}

test('a store works its standing run again and again on one entity', async () => {
  let ran = 0
  let during: (() => Promise<unknown>) | undefined
  let a = made({
    drain: async () => {
      ran++
      let work = during
      during = undefined
      await work?.()
    },
  })
  equal(await a.owe(), standing('drain'))
  equal(await a.owe(), undefined)
  await a.fx.work(a.g)
  equal([ran, await a.owed()], [1, 0])
  // The first rounds also write the hour's times and the emptied archetype.
  await a.owe()
  await a.fx.work(a.g)
  let before = a.count()
  for (let n = 0; n < 3; n++) {
    equal(await a.owe(), standing('drain'))
    await a.fx.work(a.g)
  }
  equal([ran, a.count()], [5, before])

  // Owed again under a run that may have read the queue already.
  let fresh: (string | undefined)[] = []
  during = async () => fresh.push(await a.owe())
  await a.owe()
  await a.fx.work(a.g)
  await a.fx.work(a.g)
  let [eid] = fresh
  ok(eid && eid != standing('drain'))
  equal([ran, await a.owed(), a.errors], [7, 0, []])
  equal(await a.g.get([eid!]), [])
})

test('a worker settles a standing run and leaves its entity', async () => {
  let a = made()
  a.fx.hire({
    workers: { far: ['drain'] },
    ring: () => Promise.resolve(),
    graph: () => a.g,
  })
  let served = doors(() => a.fx)
  let store = remote(async (path, init) => {
    let request = new Request(`http://store${path}`, init)
    let url = new URL(request.url)
    return url.pathname == '/query'
      ? new Response(
        stringify(await a.g.read(url.searchParams.get('q')! as '.post')),
      )
      : await served[url.pathname](request, a.g)
  }, { vocab })
  let work = async (bundles: { entity: { eid: string } }[]) => {
    equal(await a.owe(), standing('drain'))
    let [run] = await store.claim({ handlers: ['drain'], owner: 'far' })
    equal(await store.answer(run.run, run.token, { bundles }), 'done')
    equal(await a.owed(), 0)
  }
  await work([])
  await work([{ entity: { eid: 'p1' }, post: { title: 'Made' } } as never])
  let before = a.count()
  await work([])
  equal([a.count(), a.errors], [before, []])
})
