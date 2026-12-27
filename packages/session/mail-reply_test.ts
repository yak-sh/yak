import { type Comp, graph } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { effectDoc, effects } from '@yaks/effects'
import { kernelDoc } from '@yaks/kernel/vocab'
import { arrived } from '@yaks/mail'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { processDoc } from '@yaks/process/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { handling } from './handling.ts'
import { listen, pending } from './listen.ts'
import { operate } from './operating.ts'
import { sessions } from './plugin.ts'
import { statusComputed } from './status.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  processDoc,
  docDoc,
  effectDoc,
  mailDoc,
  notifyDoc,
  personaDoc,
  projectDoc,
  taskDoc,
  sessionDoc,
  toolsDoc,
])

let mailbox = async (withOperator: boolean) => {
  let reports: string[] = []
  let fx = effects(vocab, {
    owner: 'pool',
    defer: true,
    tries: 1,
    report: (error) => {
      reports.push(String(error))
    },
  })
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: statusComputed }),
    plugins: [sessions(), fx],
  })
  fx.handle(handling(g, {
    runner: {
      holder: 'pool',
      tools: [],
      model: () => Promise.reject(new Error('no model')),
    },
    starts: { opening: () => undefined },
    titles: () => Promise.resolve(undefined),
  }))
  let from = 'reader@example.org', to = 'support@example.com'
  await g.apply([
    { entity: { eid: 'project' }, project: {} },
    { entity: { eid: 'task' }, task: {}, filed: { project: 'project' } },
    { entity: { eid: 'lead' }, persona: { home: 'project' } },
    { entity: { eid: 'fixer' }, session: { task: 'task', ended: true } },
    { entity: { eid: 'reader' }, person: {}, email: { address: from } },
    { entity: { eid: 'pool' } },
    ...(withOperator
      ? [
        {
          entity: { eid: 'operator' },
          session: { operator: true, persona: 'lead' },
        },
      ]
      : []),
    {
      entity: { eid: 'sent' },
      mail: { from: to, to: from, message_id: 'sent@example.com' },
      deliver: { to: 'reader' },
      $actor: { via: 'fixer' },
    },
  ], { trusted: true })
  if (withOperator) await operate(g, null, 'operator', ['project'], Date.now())
  let receive = arrived({ graph: g, domain: 'example.com' })
  return {
    g,
    reports,
    receive: async () => {
      await g.apply(
        await receive({
          from,
          to,
          headers: new Headers({
            'Message-ID': '<reply@example.org>',
            'In-Reply-To': '<sent@example.com>',
          }),
        }, {
          eid: 'reply',
          text: 'The support reply',
          vouched: true,
          verified: true,
        }),
      )
      await fx.work(g, undefined, { passes: 1 })
    },
  }
}

let routed = await mailbox(true)
let orphan = await mailbox(false)

test('an unregistered support address hands the ended fixer’s reply to the listening operator once', async () => {
  let { g, receive, reports } = routed
  await receive()
  let lines: string[] = []
  await listen(g, { via: 'operator' }, 'operator', {
    out: (line) => lines.push(line),
    every: () =>
      Promise.reject(new Error('the operator did not hear the reply')),
    once: true,
    quiet: 0,
  })
  equal(lines.length, 1)
  equal(lines[0].endsWith('The support reply'), true)
  let [row] = await g.get(['reply'])
  equal((row.notified as Comp).via, 'operator')
  equal((row.mail as Comp).target, undefined)
  equal((row.mail as Comp).reply_to, 'sent')
  equal((row.created as Comp).by, 'reader')
  equal(await pending(g, 'operator'), [])
  equal(reports, [])
})

test('a reply nobody can hear reports the failed route without marking the letter read', async () => {
  let { g, receive, reports } = orphan
  await receive()
  equal(reports.length, 1)
  equal(reports[0].includes('No operator can hear reply'), true)
  let [row] = await g.get(['reply'])
  equal(row.notified, undefined)
})
