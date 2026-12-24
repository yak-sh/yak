// A session that works no task is titled by the model once, at its first
// reply; one that holds a task, or already has a title, is not asked about.

import type { Comp } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { docDoc } from '@yaks/doc'
import { edgeDoc } from '@yaks/edge/vocab'
import { effectDoc, effects } from '@yaks/effects'
import { kernelDoc } from '@yaks/kernel/vocab'
import { modelDoc } from '@yaks/model'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { onAccount, titling } from './title.ts'

let vocab = loadVocab([
  kernelDoc,
  docDoc,
  edgeDoc,
  taskDoc,
  modelDoc,
  sessionDoc,
  toolsDoc,
  effectDoc,
])

test('a small model titles a session that works no task', async () => {
  let asked: string[] = []
  let small = identityEid('model', ['small'])
  let fx = effects(vocab, {
    defer: true,
    report: (error) => {
      throw error
    },
  })
  let g = graph({ vocab, storage: ram(vocab), plugins: [sessions(), fx] })
  fx.handle(titling(
    g,
    onAccount(g, {
      account: () => Promise.resolve({ using: { model: small }, home: '/h' }),
      resolveModel: () =>
        Promise.resolve({
          name: 'small',
          model: (req) => {
            asked.push((req.items[0] as { text: string }).text)
            return Promise.resolve({
              items: [{ kind: 'assistant', text: 'Title: "Fix the tray".' }],
            } as never)
          },
        }),
    }),
  ))
  let turn = (s: string) => [
    { entity: { eid: s }, session: { id: s } },
    {
      entity: { eid: `${s}-asks` },
      entry: { session: s },
      content: { body: `${s} asks for a fix` },
    },
  ]
  let reply = (eid: string, s: string) => ({
    entity: { eid },
    entry: { session: s },
    output: {},
    content: { body: 'Looking.' },
  })
  await g.apply([
    { entity: { eid: small }, model: { name: 'small' } },
    ...turn('free'),
    ...turn('held'),
    {
      entity: { eid: 't' },
      task: {},
      doc: { title: 'A task' },
      claim: { session: 'held' },
    },
  ], { trusted: true })
  await g.apply([reply('r1', 'free'), reply('r2', 'held')], { trusted: true })
  await g.apply([reply('r3', 'free')], { trusted: true })
  for (let i = 0; i < 4; i++) await fx.work(g, undefined, 1)
  equal(asked.length, 1)
  equal(asked[0].includes('free asks for a fix'), true)
  equal(asked[0].includes('Looking.'), true)
  let [free, held] = await g.get(['free', 'held'])
  equal((free.doc as Comp).title, 'Fix the tray')
  equal(held.doc, undefined)
})

test('a session that opens with a tool call is titled from its brief, never the arguments', async () => {
  let asked: string[] = []
  let small = identityEid('model', ['small'])
  let fx = effects(vocab, {
    defer: true,
    report: (error) => {
      throw error
    },
  })
  let g = graph({ vocab, storage: ram(vocab), plugins: [sessions(), fx] })
  fx.handle(titling(
    g,
    onAccount(g, {
      account: () => Promise.resolve({ using: { model: small }, home: '/h' }),
      resolveModel: () =>
        Promise.resolve({
          name: 'small',
          model: (req) => {
            asked.push((req.items[0] as { text: string }).text)
            return Promise.resolve(
              { items: [{ kind: 'assistant', text: 'Fix the tray' }] } as never,
            )
          },
        }),
    }),
  ))
  await g.apply([
    { entity: { eid: small }, model: { name: 'small' } },
    { entity: { eid: 's' }, session: { id: 's' } },
    {
      entity: { eid: 'asks' },
      entry: { session: 's' },
      content: { body: 'Handle the jammed tray' },
    },
    {
      entity: { eid: 'c' },
      entry: { session: 's' },
      call: { id: 'c', name: 'graph_show', args: { ids: ['T-1'] } },
    },
  ], { trusted: true })
  for (let i = 0; i < 4; i++) await fx.work(g, undefined, 1)
  equal(asked.length, 1)
  equal(asked[0].includes('Handle the jammed tray'), true)
  equal(asked[0].includes('T-1'), false)
  equal(asked[0].includes('first-reply'), false)
  let [s] = await g.get(['s'])
  equal((s.doc as Comp).title, 'Fix the tray')
})

test('a worker that leaves hands back a title its model never answers', async () => {
  let small = identityEid('model', ['small'])
  let asked = Promise.withResolvers<void>()
  let signal: AbortSignal | undefined
  let oops: unknown[] = []
  let fx = effects(vocab, { report: (error) => void oops.push(error) })
  let g = graph({ vocab, storage: ram(vocab), plugins: [sessions(), fx] })
  fx.handle(titling(
    g,
    onAccount(g, {
      account: () => Promise.resolve({ using: { model: small }, home: '/h' }),
      resolveModel: () =>
        Promise.resolve({
          name: 'small',
          // Deaf to its signal, as a call stuck before its request is.
          model: (req) => {
            signal = req.signal
            asked.resolve()
            return new Promise(() => {})
          },
        }),
    }),
  ))
  await g.apply([
    { entity: { eid: small }, model: { name: 'small' } },
    { entity: { eid: 's' }, session: { id: 's' } },
    {
      entity: { eid: 'asks' },
      entry: { session: 's' },
      content: { body: 'Fix the tray' },
    },
  ], { trusted: true })
  await g.apply([{
    entity: { eid: 'r' },
    entry: { session: 's' },
    output: {},
    content: { body: 'Looking.' },
  }], { trusted: true })
  let up = new AbortController()
  let working = fx.work(g, up.signal)
  await asked.promise
  up.abort()
  await working
  await fx.stop()
  equal(signal?.aborted, true)
  let run = (await g.read('.effect.handler=session_title'))[0].effect as Comp
  // Still owed, with no try spent and no failure told.
  equal([run.state, run.attempts, run.lease_owner ?? null], [
    'pending',
    0,
    null,
  ])
  equal(oops, [])
})
