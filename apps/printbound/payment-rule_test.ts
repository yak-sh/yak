import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import manifest from './vocab.json' with { type: 'json' }

// Only the graph facts consumed by the declared payment rule are needed here;
// the app-door journey covers payment and order privacy separately.
let vocab = loadVocab({
  $defs: {
    order: {
      component: true,
      properties: { quote: { type: 'string', ref: 'entity' } },
    },
    custom_book: manifest.$defs.custom_book,
    custom_started: manifest.$defs.custom_started,
    print_commission: {
      component: true,
      properties: { paid: { type: 'string' } },
    },
    print_order: { component: true, properties: {} },
    print_quote: {
      component: true,
      properties: { checkout: { type: 'string' } },
    },
    print_expired: { component: true, properties: {} },
    print_payment_seen: { component: true, properties: {} },
    tool: { component: true, properties: { name: { type: 'string' } } },
    call: {
      component: true,
      properties: {
        to: { type: 'string' },
        source: { type: 'string' },
      },
    },
  },
})

let paymentStore = () => {
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [{
      name: 'payment',
      declared: ([
        'print_payment_ready',
        'print_checkout_paid',
        'start_custom_book',
      ] as const)
        .map((name) => ({ name, match: manifest.$defs[name].match })),
    }],
  })
  g.install()
  return g
}

test('late verified payment queues its expired print order once despite duplicate callbacks', async () => {
  let g = paymentStore()
  let order = crypto.randomUUID(),
    payment = crypto.randomUUID(),
    step = crypto.randomUUID()
  await g.apply([
    { entity: { eid: order }, print_order: {}, print_expired: {} },
    { entity: { eid: step }, tool: { name: 'print_step' } },
  ])
  equal((await g.read('.call')).length, 0)
  let callback = [{ entity: { eid: payment }, order: { quote: order } }]
  await g.apply(callback)
  let [queued] = await g.read('.call')
  equal(queued.call, { to: step, source: order })
  await g.apply(callback)
  await g.apply(callback)
  equal((await g.read('.call')).map((row) => row.entity.eid), [
    queued.entity.eid,
  ])
  equal((await g.read('.print_payment_seen')).map((row) => row.entity.eid), [
    payment,
  ])
})

test('a shared checkout queues fulfillment only once its platform payment arrives', async () => {
  let g = paymentStore()
  let [checkout, quote, step, payment] = Array.from(
    { length: 4 },
    () => crypto.randomUUID(),
  )
  await g.apply([
    { entity: { eid: quote }, print_quote: { checkout } },
    { entity: { eid: step }, tool: { name: 'print_step' } },
  ])
  equal(await g.read('.call'), [])
  equal(await g.read('.print_order'), [])
  let callback = [{ entity: { eid: payment }, order: { quote } }]
  await g.apply(callback)
  await g.apply(callback)
  await g.apply([{ entity: { eid: quote }, print_order: {} }])
  equal((await g.read('.call')).map((row) => row.call), [{
    to: step,
    source: quote,
  }])
})

test('only confirmed payment calls the maker, once even on replay', async () => {
  let g = paymentStore()
  let id = crypto.randomUUID(), step = crypto.randomUUID()
  await g.apply([
    { entity: { eid: id }, custom_book: { brief: { recipient: 'Pip' } } },
    { entity: { eid: step }, tool: { name: 'custom_paid' } },
  ])
  equal(await g.read('.call'), [])
  let paid = [{
    entity: { eid: id },
    print_commission: { paid: crypto.randomUUID() },
  }]
  await g.apply(paid)
  await g.apply(paid)
  equal((await g.read('.call')).map((r) => r.call), [{ to: step, source: id }])
})
