// The one row a purchase leaves, over the directory's words in memory: the
// buyer's return and the webhook land on it, and only a later term moves it.
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test, throws } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import type { Line } from '@yaks/query'
import type { Paid, Term } from '@yaks/host/payments'
import type { App, Space } from '@yaks/platform/directory-types'
import { directoryDoc, purchaseDoc } from '../directory/directory-vocab.ts'
import { fenceKeywords } from '../directory/fence.ts'
import { boughtCopy, owing, purchased, renew } from './purchases.ts'
import { platformDoc } from '@yaks/platform/vocab'

let vocab = loadVocab([
  pick(platformDoc, ['app', 'space']),
  pick(directoryDoc, ['trashed']),
  purchaseDoc,
], [fenceKeywords])

let NOW = Date.parse('2026-12-22T00:00:00.000Z')
let JAN = '2027-01-22T00:00:00.000Z'
let FEB = '2027-02-22T00:00:00.000Z'

let selling = async () => {
  let g = graph({ vocab, storage: ram(vocab) })
  let space = (slug: string) => ({ eid: mint(), slug }) as Space
  let maker = space('maker'), ann = space('ann'), other = space('other')
  let app = {
    eid: mint(),
    published: { name: 'coach', price: { cents: 4000, interval: null } },
  } as unknown as App
  await g.apply(
    [
      ...[maker, ann, other].map((s) => ({
        entity: { eid: s.eid },
        space: { slug: s.slug },
      })),
      { entity: { eid: app.eid }, app: { space: maker.eid, slug: 'coach' } },
    ],
    { trusted: true },
  )
  let term: Term | null = null
  let dir = {
    read: async (q: Line) => await g.read(q) as Bundle[],
    stamp: async ({ entities }: { entities: Bundle[] }) =>
      await g.apply(entities, { trusted: true }),
    owners: () => Promise.resolve(['maria']),
    appAt: (eid: string) =>
      Promise.resolve(eid == app.eid ? { space: maker, app } : null),
  }
  let sale = (checkout: string, over: Partial<Paid> = {}): Paid => ({
    paid: true,
    status: 'paid',
    checkout,
    payment: '',
    total: 4000,
    email: '',
    tags: { purchase: app.eid, purchase_space: ann.eid },
    ...over,
  })
  return {
    ...{ maker, ann, other, app, dir, sale },
    until: (until: string | null) =>
      term = { id: 'sub_1', until, ending: null, tags: {} },
    hear: (paid: Paid, on = maker) =>
      boughtCopy(
        dir,
        { term: () => Promise.resolve(term) },
        on,
        'acct',
        paid,
        NOW,
      ),
    renewed: () => renew(dir, 'sub_1', () => Promise.resolve(term)),
    held: () => purchased(dir, app.eid, ann.eid),
    owed: async (person = 'ann') =>
      (await owing(
        dir,
        { space: maker, app },
        [maker, ann, other],
        person,
        NOW,
      ))
        .map((s) => s.slug),
    rows: async () => (await g.read('.purchase')).length,
  }
}

test('a paid checkout heard twice is one purchase, and only its space stops owing', async () => {
  let k = await selling()
  equal(await k.owed(), ['ann', 'other'])
  equal(await k.owed('maria'), [])
  equal(await k.hear(k.sale('cs_1', { paid: false })), 'not paid')
  equal(await k.hear(k.sale('cs_1')), 'purchased')
  equal(await k.hear(k.sale('cs_1')), 'unchanged')
  equal(await k.rows(), 1)
  equal(await k.owed(), ['other'])
})

test("a payment account is believed only about its own space's apps", async () => {
  let k = await selling()
  equal(await k.hear(k.sale('cs_1'), k.other), 'not their app')
  equal(await k.rows(), 0)
})

test('a second paid checkout keeps the first purchase and says so each time', async () => {
  let k = await selling()
  equal(await k.hear(k.sale('cs_1')), 'purchased')
  equal(await k.hear(k.sale('cs_2')), 'paid twice')
  equal(await k.hear(k.sale('cs_2')), 'paid twice')
  equal(await k.hear(k.sale('cs_1')), 'unchanged')
  equal((await k.held())?.checkout, 'cs_1')
})

test('two checkouts heard at once are one purchase and one paid twice', async () => {
  let k = await selling()
  let did = await Promise.all([k.hear(k.sale('cs_1')), k.hear(k.sale('cs_2'))])
  equal(did.sort(), ['paid twice', 'purchased'])
  equal(await k.rows(), 1)
})

test('a second subscription is paid twice while both are current', async () => {
  let k = await selling()
  k.until(JAN)
  await k.hear(k.sale('cs_1', { subscription: 'sub_1' }))
  k.until(FEB)
  let second = k.sale('cs_2', { subscription: 'sub_2' })
  equal(await k.hear(second), 'paid twice')
  equal((await k.held())?.checkout, 'cs_1')
  // One that has since ended is an old word, not a payment to give back.
  k.until('2026-12-01T00:00:00.000Z')
  equal(await k.hear(second), 'unchanged')
})

test('a subscription is current through its paid term, and renewing moves it', async () => {
  let k = await selling()
  let first = k.sale('cs_1', { subscription: 'sub_1' })
  equal(await k.renewed(), 'no purchase for that subscription')
  // With no term to read, nothing is written: an empty until is for good.
  await throws(() => k.hear(first))
  equal(await k.rows(), 0)
  k.until(JAN)
  equal(await k.hear(first), 'purchased')
  equal((await k.held())?.until, JAN)
  k.until(FEB)
  equal(await k.renewed(), 'purchase updated')
  equal(await k.renewed(), 'unchanged')
  equal((await k.held())?.until, FEB)
  k.until('2026-12-01T00:00:00.000Z')
  await k.renewed()
  equal(await k.owed(), ['ann', 'other'])
  // Bought again, the same row holds the new purchase.
  equal(await k.hear(k.sale('cs_2')), 'purchased')
  equal(await k.rows(), 1)
  let held = await k.held()
  equal([held?.checkout, held?.until ?? null], ['cs_2', null])
  equal(await k.owed(), ['other'])
})
