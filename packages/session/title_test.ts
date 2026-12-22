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
import { titling } from './title.ts'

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
  fx.handle(titling(g, {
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
  }))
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
  let [free, held] = await g.get(['free', 'held'])
  equal((free.doc as Comp).title, 'Fix the tray')
  equal(held.doc, undefined)
})
