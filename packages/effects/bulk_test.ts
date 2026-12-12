import { type Bundle, derivedEid, graph } from '@yaks/graph'
import { eq, present } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { bulk, effectDoc, effects } from './mod.ts'

let text = { type: 'string' }
let vocab = loadVocab([effectDoc, {
  $defs: {
    subscriber: { component: true, properties: { topic: text } },
    article: { component: true, properties: { topic: text } },
    notice: { component: true, properties: { channel: text } },
    retired: { component: true },
    sent: { component: true },
    due: { component: true },
    queue: { rule: true, match: '.notice !sent +!due' },
    subscribe: { effect: true, created: ['subscriber'], removed: ['retired'] },
    notify: {
      effect: true,
      created: ['bulk_job'],
      target: '.bulk_job.name=notify',
    },
  },
}])
let reader = { eid: 'reader' }
let article = (eid: string, topic = 'books') => ({
  entity: { eid },
  article: { topic },
})
let notice = (article: string, channel: string) => ({
  entity: { eid: derivedEid(JSON.stringify([article, channel])) },
  notice: { channel },
})

let setup = async () => {
  let notify = bulk<{ topic: string }>({
    name: 'notify',
    target: 'subscriber',
    retired: 'retired',
    source: ({ topic }) => eq('article.topic', topic),
    parts: () => ['email', 'sms', 'email'],
    skip: ['notice', 'sent'],
    plan: (rows, _, channel) => rows.map((b) => notice(b.entity.eid, channel)),
  })
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [effects(vocab, { owes: 'declared' })],
  })
  let turn = async () => {
    let fx = effects(vocab, { write: { graph: g } })
    fx.handle({ subscribe: notify.start, notify: notify.fill })
    await fx.work(g, undefined, 1)
    await fx.stop()
  }
  await g.apply([
    { entity: reader, subscriber: { topic: 'books' } },
    article('one'),
    article('two'),
    article('three', 'films'),
  ])
  await turn()
  let jobs = await g.read('.bulk_job')
  return {
    g,
    jobs,
    turn,
    replay: (job: Bundle) =>
      notify.fill(
        { entity: job.entity, name: 'bulk_job', kind: 'created' },
        g.outside,
        (b, expand) => g.apply(b, { trusted: true, expand }),
      ),
    progress: () => notify.progress(g, present('notice'), 'sent'),
  }
}

test('each part uses current rows and leaves concurrent work outside progress', async () => {
  let { g, jobs, turn, progress, replay } = await setup()
  equal(jobs.length, 2)
  await g.apply([notice('one', 'sms'), article('four'), {
    ...notice('two', 'email'),
    sent: {},
  }])
  await turn()
  equal((await g.read('.bulk_planned')).length, 2)
  equal((await g.read('.bulk_output .due')).length, 4)
  equal(await progress(), { done: 0, total: 4 })
  await g.apply([
    { entity: notice('one', 'email').entity, sent: {} },
    article('five'),
  ])
  let other = { eid: 'digest' }
  await g.apply([
    {
      entity: other,
      bulk_job: { name: 'digest', target: reader.eid, part: 'daily' },
    },
    { ...notice('five', 'digest'), bulk_output: { job: other.eid } },
  ])
  for (let job of jobs) await replay(job)
  equal(await progress(), { done: 1, total: 4 })
})

test('a retired target stops queued jobs and can restart', async () => {
  let { g, turn, progress } = await setup()
  await g.apply([{ entity: reader, retired: {} }])
  await turn()
  equal(await progress(), { done: 0, total: 0 })
  await g.apply([{ entity: reader, retired: null }])
  await turn()
  await turn()
  equal(await progress(), { done: 0, total: 4 })
})

test('a refused job leaves neither the mark nor its outputs', async () => {
  let { g, jobs, replay } = await setup()
  let reject = (batch: Bundle[]) => {
    if (batch.some((b) => b.notice)) throw Error('quota')
    return batch
  }
  g.use({ name: 'budget', hooks: { commit: reject } })
  await throws(
    () => replay(jobs[0]),
    'quota',
  )
  equal(await g.read('.bulk_planned|.notice'), [])
})
