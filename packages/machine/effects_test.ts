// What a worker handover does to a command still running.
import { equal, test } from '@yaks/testing'
import { system } from '@yaks/fp'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { Busy } from '@yaks/tools/errors'
import { effectDoc, effects } from '@yaks/effects'
import {
  answering,
  effectResult,
  type Operation,
  requestEffect,
} from '@yaks/effects/invocation'
import declared from './effect-vocab.json' with { type: 'json' }

test('a shell run a handover cuts is run again, not failed', async () => {
  let vocab = loadVocab([toolsDoc, effectDoc, declared])
  let storage = ram(vocab)
  let now = 0
  let worker = (owner: string, run: Operation) => {
    let fx = effects(vocab, {
      owner,
      write: (b) => g.apply(b, { trusted: true }),
      clock: { ...system, now: () => now },
      gone: () => true,
    })
    let g = graph({ storage, vocab, plugins: [fx] })
    fx.handle({ shell: answering('shell', run) })
    return { g, fx }
  }
  let started = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  let old = worker(mint(), async () => {
    started.resolve()
    await finish.promise
    return { body: 'old' }
  })
  await old.fx.work(old.g, undefined, 0)
  let id = mint()
  await requestEffect(old.g, 'shell', { command: 'sleep 90' }, {
    id,
    defer: true,
  }).catch((e) => {
    if (!(e instanceof Busy)) throw e
  })
  await started.promise
  let draining = old.fx.stop()
  await old.fx.handoff(60_000)
  now = 60_000
  let next = worker(mint(), () => ({ body: 'process exited 0' }))
  await next.fx.work(next.g)
  await next.fx.idle()
  finish.resolve()
  await draining
  let [answer] = await next.g.get([effectResult(id)])
  equal(answer.exception, undefined)
  equal(answer.content, { body: 'process exited 0' })
})
