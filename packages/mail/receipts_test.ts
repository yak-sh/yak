import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { mailDoc } from './vocab.ts'
import type { Delivery } from '@yaks/host/senders'
import type { Bundle } from '@yaks/graph'
import { receipted, unsent } from './receipts.ts'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({ vocab, storage: ram(vocab) })
let sent = crypto.randomUUID(), deleted = crypto.randomUUID()
let raced = crypto.randomUUID(), absent = crypto.randomUUID()
let simultaneous = crypto.randomUUID()
await g.apply([sent, deleted, raced, simultaneous].map((eid) => ({
  entity: { eid },
  mail: { from: 'hello@example.com' },
})))
await g.apply([{ entity: { eid: deleted }, tombstone: {} }])
let receipt = (letter: string, id = 'sent@example.com') => ({ letter, id })
let [before] = await g.get([simultaneous])

test('a delivery receipt fills its letter once and refuses a conflicting Message-ID', async () => {
  await receipted(g, receipt(sent))
  await receipted(g, receipt(sent))
  equal((await g.get([sent]))[0].mail, {
    from: 'hello@example.com',
    message_id: 'sent@example.com',
  })
  await assertRejects(
    () => receipted(g, receipt(sent, 'another@example.com')),
    Error,
    'disagrees with the recorded Message-ID',
  )
})

test('a delivery receipt for a deleted letter acknowledges it without restoring it', async () => {
  await receipted(g, receipt(deleted))
  equal((await g.get([deleted]))[0].tombstone, {})
})

test('concurrent delivery receipts for the same Message-ID settle without conflict', async () => {
  let graph = { get: () => [before], apply: g.apply }
  await Promise.all([
    receipted(graph, receipt(simultaneous)),
    receipted(graph, receipt(simultaneous)),
  ])
  equal((await g.get([simultaneous]))[0].mail, {
    from: 'hello@example.com',
    message_id: 'sent@example.com',
  })
})

test('a delivery receipt for an unknown letter still waits for its record', async () => {
  await assertRejects(
    () => receipted(g, receipt(absent)),
    Error,
    'awaits its recorded letter',
  )
  equal(await g.get([absent]), [])
})

test('a receipt racing a letter deletion leaves the letter deleted', async () => {
  await receipted({
    get: g.get,
    apply: async (bundles, opts) => {
      await g.apply([{ entity: { eid: raced }, tombstone: {} }])
      return await g.apply(bundles, opts)
    },
  }, receipt(raced))
  let [row] = await g.get([raced])
  equal(row.tombstone, {})
  equal(row.mail, undefined)
})

let at = '2026-12-30T15:00:00.000Z'
let to = 'ana@example.com'
let reads = async (eid: string): Promise<Bundle> => (await g.get([eid]))[0]
let mailed = async (more: Partial<Bundle> = {}): Promise<string> => {
  let eid = crypto.randomUUID()
  await g.apply([{
    entity: { eid },
    mail: { from: 'hello@example.com', to },
    deliver: { to: crypto.randomUUID(), accepted: at },
    ...more,
  }], { trusted: true })
  return eid
}
let said = (letter: string, more: Partial<Delivery>): Delivery => ({
  letter,
  to: [to],
  at,
  ...more,
})
let refused = { outcome: 'bounced', reason: 'No.', refused: true } as const
let [arrives, late, copied, held, spam, quick] = await Promise.all([
  mailed(),
  mailed({ delivered: { at } }),
  mailed(),
  mailed(),
  mailed({ delivered: { at } }),
  mailed({ mail: { from: 'hello@example.com' } }),
])

test('a letter is delivered once the other side takes it', async () => {
  equal(await receipted(g, said(arrives, {})), false)
  equal((await reads(arrives)).delivered, undefined)
  equal(await receipted(g, said(arrives, { outcome: 'delivered' })), true)
  equal((await reads(arrives)).delivered, { at })
})

test('a later bounce replaces delivered, and nothing after it does', async () => {
  equal(await receipted(g, said(late, refused)), true)
  equal(await receipted(g, said(late, refused)), false)
  equal(await receipted(g, said(late, { outcome: 'delivered' })), false)
  let row = await reads(late)
  equal([row.delivered, row.bounced], [undefined, {
    at,
    reason: 'No.',
    refused: true,
  }])
})

test("a copy's bounce says nothing of the letter", async () => {
  let copy = said(copied, { ...refused, to: ['owner@example.com'] })
  equal(await receipted(g, copy), false)
  equal((await reads(copied)).bounced, undefined)
})

test('a delay is said on the letter until it arrives', async () => {
  let waiting = async () => (await reads(held)).deliver as { waiting?: string }
  await receipted(g, said(held, { outcome: 'delayed', reason: 'Not yet.' }))
  equal((await waiting()).waiting, 'Not yet.')
  await receipted(g, said(held, { outcome: 'delivered' }))
  equal((await waiting()).waiting, undefined)
})

test('a spam report is kept beside delivered', async () => {
  await receipted(g, said(spam, { outcome: 'complained' }))
  let row = await reads(spam)
  equal([row.delivered, row.complained], [{ at }, { at }])
})

test('a bounce quicker than the send still lands', async () => {
  equal(await receipted(g, said(quick, refused)), true)
})

test('only a letter the provider never sent is a failure to report', () => {
  equal(unsent(said(late, refused)), undefined)
  equal(!!unsent(said(late, { outcome: 'bounced', reason: 'Blocked.' })), true)
})
