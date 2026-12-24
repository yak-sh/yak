import { effectDoc, effects } from '@yaks/effects'
import { type Bundle, graph, mint } from '@yaks/graph'
import { guarded } from '@yaks/graph/guard'
import { ram } from '@yaks/ram'
import { clock, equal, match, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { directoryDoc } from '../directory/directory-vocab.ts'
import { platformDoc } from '@yaks/platform/vocab'
import { invoicing, issuingInvoices, requestInvoice } from './plan-invoice.ts'

let vocab = loadVocab([
  pick(platformDoc, ['space', 'plan']),
  pick(directoryDoc, ['plan_invoice', 'invoice_attempt', 'issue_plan_invoice']),
  effectDoc,
])

let fixture = async () => {
  let time = clock(), faults: unknown[] = [], calls: string[] = []
  let writer = effects(vocab, { owes: 'declared' })
  let g = graph({ vocab, storage: ram(vocab), plugins: [writer] })
  let space = { eid: mint(), plan: null }
  let entity = { eid: space.eid }
  let apply = (rows: Bundle[]) => g.apply(rows, { trusted: true })
  await apply([{ entity, space: { slug: 's' } }])
  let ask = (email: string) =>
    guarded(g, [
      requestInvoice(space, { email, name: 'Acme' }, 'owner@example.test'),
    ], { trusted: true })
  let status = (target: string | { slug: string } = space.eid) =>
    invoicing({ read: async (q) => await g.read(q) }, target)
  // A different worker handles each attempt.
  let pass = async (outage: boolean) => {
    let worker = effects(vocab, {
      clock: time,
      singleOwner: true,
      write: apply,
      report: (error) => void faults.push(error),
    })
    worker.handle(
      issuingInvoices(() => Promise.resolve(space), (_, { key, email }) => {
        calls.push(key + email)
        return outage
          ? Promise.reject(new Error('private response'))
          : Promise.resolve()
      }),
    )
    await worker.work(g, undefined, 1)
    return await status()
  }
  return { ask, pass, status, time, calls, faults, apply, entity }
}

let retry = await fixture()
let email = 'billing@example.test'
await retry.ask(email)
let pending = await retry.status()
let atAddress = await retry.status({ slug: 's' })
let accepted = await retry.ask('other@example.test')
let interrupted = await retry.pass(true)
await retry.time.advance(5000)
let sent = await retry.pass(false)
test('a saved invoice survives an outage and a repeat submit without changing its recipient or provider key', () => {
  equal(accepted, false)
  match(pending, { state: 'pending', message: /saved your invoice request/ })
  equal(atAddress, pending)
  equal(retry.faults.length, 1)
  match(interrupted, { state: 'retrying', message: /try again automatically/ })
  equal(JSON.stringify(interrupted).includes('private response'), false)
  equal(retry.calls.length, 2)
  equal(retry.calls[0], retry.calls[1])
  equal(retry.calls[1].endsWith(email), true)
  equal(sent, null)
})

let stopped = await fixture()
await stopped.ask(email)
await stopped.apply([{
  entity: stopped.entity,
  invoice_attempt: { count: 11 },
}])
test('a terminal invoice attempt stays stopped on replay', async () => {
  match(await stopped.pass(false), {
    state: 'failed',
    message: /Contact support/,
  })
  equal(stopped.calls, [])
})
