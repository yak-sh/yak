import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools/vocab'
import { Busy } from '@yaks/tools/errors'
import { effectDoc, effects } from './mod.ts'
import {
  answering,
  callRun,
  effectEid,
  effectResult,
  requestEffect,
} from './invocation.ts'

let effect: VocabDoc = {
  $defs: {
    request: {
      component: true,
      type: 'object',
      properties: { url: { type: 'string' } },
    },
    fetch: { effect: true, call: true, tries: 1, idempotent: false },
    send_request: {
      effect: true,
      match: '*request, .request.url=$url',
      owe: 'fetch',
      args: { method: 'POST', url: '$url' },
    },
    wake: {
      component: true,
      type: 'object',
      properties: { every: { type: 'string' } },
    },
    fired: {
      component: true,
      type: 'object',
      properties: { at: { type: 'string' } },
    },
  },
}

let fixture = () => {
  let vocab = loadVocab([toolsDoc, effectDoc, effect])
  let observed: unknown[] = []
  let fx = effects(vocab, {
    write: (b) => g.apply(b, { trusted: true }),
    defer: true,
  })
  let g = graph({ vocab, storage: ram(vocab), plugins: [fx] })
  fx.handle({
    fetch: answering('fetch', (args) => {
      observed.push(args)
      return { body: String(args.url), value: { status: 200 } }
    }),
    call_ready: () => observed.push('graph tool'),
    call_woken: () => observed.push('scheduled graph tool'),
  })
  return { g, fx, observed }
}

test('registries sharing a vocabulary keep the same graph call plan', () => {
  let vocab = loadVocab([toolsDoc, effectDoc, effect])
  let plan = () =>
    effects(vocab).slots().find((slot) => slot.id == 'call_ready')!.plan
  let before = structuredClone(plan())
  equal(plan(), before)
})

test('calls to a callable effect leave one result without running a graph tool', async () => {
  let { g, fx, observed } = fixture()
  let eid = mint()
  let call = {
    to: effectEid('fetch'),
    id: 'provider-id',
    args: { url: 'https://example.com' },
  }
  await g.apply([{ entity: { eid }, call }])
  await g.apply([{
    entity: { eid },
    call: { args: { url: 'https://example.net' } },
  }])
  await fx.work(g)
  equal(observed, [call.args])
  let [answer] = await g.get([effectResult(eid)])
  equal(answer.content, { body: call.args.url })
  equal(answer.output, { source: eid, id: call.id, value: { status: 200 } })
  equal((await g.get([callRun(eid)])).length, 0)
})

test('a call asks the store only about the effect it names, as last written', async () => {
  let other: VocabDoc = { $defs: { post: { effect: true, call: true } } }
  let vocab = loadVocab([toolsDoc, effectDoc, effect, other])
  let ran: string[] = [], asked: string[] = []
  let store = ram(vocab)
  let fx = effects(vocab, {
    write: (b) => g.apply(b, { trusted: true }),
    defer: true,
  })
  let g = graph({
    vocab,
    plugins: [fx],
    storage: {
      ...store,
      tx: (body) =>
        store.tx((tx) =>
          body({
            ...tx,
            read: (q, o, comps) => {
              asked.push(JSON.stringify(q))
              return tx.read(q, o, comps)
            },
          })
        ),
    },
  })
  let run = (name: string) => answering(name, () => (ran.push(name), {}))
  fx.handle({ fetch: run('fetch'), post: run('post') })
  let about = (name: string) => asked.some((q) => q.includes(effectEid(name)))
  let eid = mint()
  await g.apply([
    { entity: { eid }, call: { to: effectEid('post'), args: {} } },
    { entity: { eid }, call: { to: effectEid('fetch') } },
  ])
  equal([about('fetch'), about('post')], [true, false])
  await fx.work(g)
  equal(ran, ['fetch'])
})

test('a declared match sends captured arguments and records a result against its subject', async () => {
  let { g, fx, observed } = fixture()
  let eid = mint()
  await g.apply([{ entity: { eid }, request: { url: 'https://example.com' } }])
  await fx.work(g)
  equal(observed, [{ method: 'POST', url: 'https://example.com' }])
  let [answer] = await g.read('.output&?result&?content')
  equal(answer.content, { body: 'https://example.com' })
  equal((answer.output as Record<string, unknown>).source, eid)
  equal((answer.result as Record<string, unknown>).call, undefined)
  equal((await g.read('.call')).length, 0)
})

test('each recurring wake gets a separate effect call and result', async () => {
  let { g, fx, observed } = fixture()
  let eid = mint()
  let args = { url: 'https://example.com' }
  await g.apply([{
    entity: { eid },
    call: { to: effectEid('fetch'), args },
    wake: { every: '1m' },
  }])
  await fx.work(g)
  equal(observed, [])
  for (let at of ['2026-12-02T12:00:00Z', '2026-12-02T12:01:00Z']) {
    await g.apply([{ entity: { eid }, fired: { at } }])
  }
  await fx.work(g)
  equal(observed, [args, args])
  let calls = await g.read(line`.call.source=${eid}`)
  equal(calls.length, 2)
  equal((await g.read('.result')).length, 2)
  for (let call of calls) {
    let [answer] = await g.get([effectResult(call.entity.eid)])
    equal((answer.result as Record<string, unknown>).call, call.entity.eid)
  }
})

test('a caller can yield while its operation runs and pick up the same result', async () => {
  let { g, fx, observed } = fixture()
  let id = mint()
  let args = { url: 'https://example.com' }
  let refused = await requestEffect(g, 'fetch', args, { id, defer: true })
    .catch((error) => error)
  equal(refused instanceof Busy, true)
  await fx.work(g)
  let answer = await requestEffect(g, 'fetch', () => {
    throw new Error('The committed request already has its arguments.')
  }, { id, defer: true })
  equal(answer.content, { body: args.url })
  equal(observed, [args])
})
