// Each pass runs under a new worker, including the one after a failure.
import { type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, match, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { effects } from './registry.ts'
import { pooledBlog } from './testing.ts'
import type { Action } from './perform.ts'

let vocab = loadVocab([...pooledBlog.docs, {
  $defs: {
    mailing: {
      component: true,
      properties: {
        count: { type: 'integer' },
        error: { type: 'string' },
        next: { type: 'string' },
      },
    },
  },
}])
let stamp = (ms: number) => new Date(ms).toISOString()

let fixture = async (count = 0, next?: string, singleOwner = true) => {
  let storage = ram(vocab), time = clock(), faults: unknown[] = []
  let writer = effects(vocab, { owes: 'declared' })
  let g = graph({ storage, vocab, plugins: [writer] })
  let entity = { eid: 'article' }
  await g.apply([{
    entity,
    post: {},
    mailing: { count, ...next ? { next } : {} },
  }])
  let calls = 0
  let pass = async (options: Partial<Action<string>> = {}) => {
    let fx = effects(vocab, {
      clock: time,
      singleOwner,
      write: (bs) => g.apply(bs, { trusted: true }),
      report: (e) => void faults.push(e),
    })
    fx.handle({
      post_note: async (e, tx, _, attempt) => {
        let [row] = await tx.get([e.entity.eid])
        await attempt!.perform!({
          previous: row.mailing as { count: number; next?: string },
          backoff: { baseMs: 20, capMs: 50 },
          record: (r) => ({
            mailing: r.attempt,
            post: { body: r.state == 'succeeded' ? r.value : r.state },
          }),
          ...options,
          run: (signal) => {
            calls++
            return options.run?.(signal) ?? Promise.resolve('sent')
          },
        })
      },
    })
    await fx.work(g, undefined, 1)
    let [row] = await g.get([entity.eid])
    let [pending] = await g.read('.effect.handler=post_note')
    return { row, pending: pending?.effect as Comp | undefined, calls, faults }
  }
  return { pass, time }
}
let failing = {
  run: () => Promise.reject(Error('busy')),
  classify: () => ({ reason: 'busy' }),
}
let imported = await fixture(5, stamp(100), false)
let early = await imported.pass()
await imported.time.advance(100)
let limited = await imported.pass({
  ...failing,
  classify: () => ({ defer: true, after: 150 }),
})
await imported.time.advance(150)
let busy = await imported.pass({ ...failing, tries: 8 })
await imported.time.advance(50)
let delivered = await imported.pass()
test('an imported due time, rate limit and capped delay survive worker changes', () => {
  equal(early.calls, 0)
  equal(early.pending?.next, stamp(100))
  match(limited.row, { mailing: { count: 5, error: 'busy', next: stamp(250) } })
  equal(limited.pending?.next, stamp(250))
  match(busy.row, { mailing: { count: 6, next: stamp(300) } })
  equal(busy.pending?.next, stamp(300))
  equal(delivered.calls, 3)
  equal(delivered.row.mailing, { count: 7 })
  match(delivered.row, { post: { body: 'sent' } })
  equal(delivered.pending, undefined)
  equal(delivered.faults, [])
})

for (let stop of [true, false]) {
  let { pass } = await fixture()
  test(
    (stop ? 'a permanent error' : 'an exhausted operation') +
      ' leaves a failed target without another run',
    async () => {
      let result = await pass({
        ...failing,
        tries: stop ? Infinity : 1,
        classify: () => ({ stop }),
      })
      match(result.row, {
        post: { body: 'failed' },
        mailing: { count: 1, error: 'busy' },
      })
      equal(result.pending, undefined)
    },
  )
}

let hung = (signal: AbortSignal) =>
  new Promise<string>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    })
  )
let { time, pass } = await fixture()
let request = pass({ run: hung, timeout: 10 })
await time.advance(10)
let timeout = await request
test('deadline aborts the call and schedules a retry from the deadline', () => {
  match(timeout.row, { mailing: { count: 1, next: stamp(30) } })
  equal(timeout.faults, [])
})
await time.advance(20)
let controller = new AbortController()
let running = pass({ run: hung, timeout: 10, signal: controller.signal })
await time.advance(1)
controller.abort()
let stopped = await running
test('worker cancellation refunds the attempt and cancels its deadline', () => {
  equal(stopped.row.mailing, timeout.row.mailing)
  ok(stopped.pending)
  equal(time.pending(), 0)
})

let recurring = await fixture(9)
test('an unbounded operation reports unexpected errors and keeps retrying within jitter', async () => {
  let error = Error('network')
  let result = await recurring.pass({
    tries: Infinity,
    run: () => Promise.reject(error),
    backoff: { baseMs: 500, capMs: 60_000, jitter: 0.5 },
  })
  equal(result.faults, [error])
  match(result.row, { mailing: { count: 10, error: 'network' } })
  let due = Date.parse(String(result.pending?.next))
  ok(due >= 30_000 && due <= 60_000)
})
