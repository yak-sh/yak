// Who hears a letter, asked of `hearers` and heard through `pending`. The two
// letters of December 29 and 30 are the cases: a venture's own shipping notice
// and a customer's reply, both once given to a standing session while the
// operator was listening one project over.

import { graph } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { kernelDoc } from '@yaks/kernel/vocab'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { processDoc } from '@yaks/process/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { hearers } from './letters.ts'
import { pending } from './listen.ts'
import { LEASE, operate } from './operating.ts'
import { sessions } from './plugin.ts'
import { statusComputed } from './status.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  processDoc,
  docDoc,
  mailDoc,
  notifyDoc,
  personaDoc,
  projectDoc,
  taskDoc,
  sessionDoc,
  toolsDoc,
])

let now = Date.now()
let CUSTOMER = 'neal@example.org', SHOP = 'hello@shop.example'

// The graph's project, whose operator takes what nobody else is there for,
// and a venture beside it. `standing` is an idle standing session homed at
// the venture; `shep` and `clerk` are sessions a person opened.
let box = async (locks: [string, string, number?][]) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: statusComputed }),
    plugins: [sessions()],
  })
  let operator = (eid: string, persona: string, standing = false) => ({
    entity: { eid },
    session: {
      persona,
      operator: true,
      ...standing ? { standing: 'TM' } : {},
    },
  })
  await g.apply([
    { entity: { eid: 'graph' }, project: {}, catchall: {} },
    { entity: { eid: 'shop' }, project: {} },
    {
      entity: { eid: 'till' },
      email: { address: SHOP },
      filed: { project: 'shop' },
    },
    { entity: { eid: 'loose' }, email: { address: 'probe@shop.example' } },
    { entity: { eid: 'neal' }, email: { address: CUSTOMER } },
    { entity: { eid: 'lead' }, persona: { home: 'graph' } },
    { entity: { eid: 'seller' }, persona: { home: 'shop' } },
    operator('standing', 'seller', true),
    operator('clerk', 'seller'),
    operator('shep', 'lead'),
    { entity: { eid: 'worker' }, session: { persona: 'seller' } },
    {
      entity: { eid: 'gone' },
      session: { persona: 'seller', ended: true },
    },
    ...['worker', 'gone'].map((via) => ({
      entity: { eid: `sent-${via}` },
      mail: { from: SHOP, to: CUSTOMER },
      deliver: { to: 'neal' },
      $actor: { by: 'till', via },
    })),
    { entity: { eid: 'job' }, task: {}, filed: { project: 'shop' } },
    { entity: { eid: 'fixer' }, session: { task: 'job', ended: true } },
    {
      entity: { eid: 'sent-fixer' },
      mail: { from: 'support@shop.example', to: CUSTOMER },
      deliver: { to: 'neal' },
      $actor: { via: 'fixer' },
    },
  ], { trusted: true })
  for (let [session, project, at = now] of locks) {
    await operate(g, null, session, [project], at)
  }
  await g.apply([
    {
      entity: { eid: 'notice' },
      mail: { from: SHOP, to: SHOP, target: 'till', verified: true },
      $actor: { by: 'till' },
    },
    ...['worker', 'gone'].map((via) => ({
      entity: { eid: `reply-${via}` },
      mail: {
        from: CUSTOMER,
        to: SHOP,
        target: 'till',
        reply_to: `sent-${via}`,
        verified: true,
      },
      $actor: { by: 'neal' },
    })),
    {
      entity: { eid: 'to-loose' },
      mail: { from: CUSTOMER, target: 'loose', verified: true },
    },
    {
      entity: { eid: 'code' },
      mail: { from: SHOP, target: 'till', verified: true, sign_in: true },
    },
    ...[['stray', true], ['forged', false]].map(([eid, verified]) => ({
      entity: { eid: String(eid) },
      mail: {
        from: CUSTOMER,
        to: 'support@shop.example',
        reply_to: 'sent-fixer',
        verified,
      },
      $actor: {},
    })),
  ], { trusted: true })
  return g
}

let LETTERS = ['notice', 'reply-gone']
let both = (session?: string) => [session, session]
let heard = async (g: Awaited<ReturnType<typeof box>>) => {
  let by = await hearers(g, LETTERS, now)
  return LETTERS.map((l) => by.get(l))
}

let next = await box([['shep', 'graph']])
let own = await box([['shep', 'graph'], ['clerk', 'shop']])
let lapsed = await box([['shep', 'graph'], ['clerk', 'shop', now - LEASE - 1]])
let nobody = await box([])
let later = await box([])

test('a venture nobody operates has its notice and its customer’s reply heard by the catch-all operator', async () =>
  equal(await heard(next), both('shep')))

test('a venture’s own operator hears its letters first', async () =>
  equal(await heard(own), both('clerk')))

test('a lapsed lock hears nothing', async () =>
  equal(await heard(lapsed), both('shep')))

test('with no lock held letters wait, whatever standing session is open', async () => {
  equal(await heard(nobody), both(undefined))
  equal(await pending(nobody, 'standing'), [])
})

test('the next session to take the lock hears what waited', async () => {
  await operate(later, null, 'shep', ['graph'], now)
  let ids = (await pending(later, 'shep')).map(({ item }) => item.entity.eid)
  equal(ids.sort(), [...LETTERS, 'stray'].sort())
})

test('a reply to a working session stays its own, whoever holds the lock', async () => {
  let by = await hearers(own, ['reply-worker'], now)
  equal(by.get('reply-worker'), 'worker')
})

test('a reply at an address no project has goes by the work it answers, only when verified', async () => {
  let by = await hearers(own, ['stray', 'forged'], now)
  equal([by.get('stray'), by.get('forged')], ['clerk', undefined])
})

test('a letter to an address no project has, and a sign-in code, wake nobody', async () =>
  equal([...await hearers(next, ['to-loose', 'code'], now)], []))
