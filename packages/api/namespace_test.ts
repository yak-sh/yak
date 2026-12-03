import { graph, mint, token } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { type Frame, subscriptions } from './subs.ts'

let id = () => `urn:uuid:${mint()}`
let ns = { label: '@test/local' }
let price = id(), amount = id()
let own = (name = 'price', prop = 'amount'): VocabDoc => ({
  label: ns.label,
  $defs: {
    [name]: {
      $id: price,
      component: true,
      properties: { [prop]: { $id: amount, type: 'number' } },
    },
    saved: {
      component: true,
      properties: {
        query: { type: 'string', format: 'query' },
        during: {
          type: 'array',
          items: {
            type: 'object',
            properties: { match: { type: 'string', format: 'query' } },
          },
        },
      },
    },
  },
})
let base: VocabDoc = {
  label: '@test/base',
  $defs: {
    price: {
      $id: id(),
      component: true,
      properties: { cents: { $id: id(), type: 'number' } },
    },
  },
}

test('graph namespaces share the store while keeping reads, writes and guards in their own labels', async () => {
  let vocab = loadVocab([base, own()])
  let storage = ram(vocab)
  let g = graph({ storage, vocab, provenance: false })
  let local = g.in(ns)
  equal(g.in({ label: '@test/other' }) === g, true)
  let eid = mint()
  await local.apply([{
    entity: { eid },
    price: { amount: 7 },
    '@test/base:price': { cents: 99 },
    saved: {
      query: '.price.amount=7',
      during: [{ match: '$row .price; +price.amount=8' }],
    },
  }])
  equal((await local.read('.price.amount=7'))[0].price, { amount: 7 })
  equal((await g.in({ label: base.label }).get([eid]))[0].price, { cents: 99 })
  equal(await local.rows('.price .fields=price.amount'), [{
    eid,
    'price.amount': 7,
  }])
  let [raw] = await storage.get([eid])
  let component = vocab.comp('@test/local:price')!.id
  let property = vocab.prop('@test/local:price', 'amount')!.id
  equal(raw.saved, {
    query: `.${component}.${property}=7`,
    during: [{ match: `$row&.${component}; +${component}.${property}=8` }],
  })
  equal((await local.get([eid]))[0].saved, {
    query: '.price.amount=7',
    during: [{ match: '$row&.price; +price.amount=8' }],
  })
  equal((await g.get([eid]))[0].saved, {
    query: '.@test/local:price.amount=7',
    during: [{ match: '$row&.@test/local:price; +@test/local:price.amount=8' }],
  })
  await local.apply([{
    entity: { eid },
    $was: {
      price: { amount: token(7) },
      saved: { query: token('.price.amount=7') },
    },
    price: { amount: 8 },
  }])
  equal((await local.get([eid]))[0].price, { amount: 8 })
})

test('a subscriber keeps its query across a rename and receives the new labels', async () => {
  let vocab = loadVocab([base, own()])
  let storage = ram(vocab)
  let g = graph({ storage, vocab, provenance: false })
  let local = g.in(ns)
  let eid = mint()
  let frames: Frame[] = []
  let subs = subscriptions(local)
  try {
    await local.apply([{
      entity: { eid },
      price: { amount: 7 },
      saved: { query: '.price.amount=7' },
    }])
    await subs.open((frame) => frames.push(frame), 'one', '.price ?saved')
    equal(frames.at(-1)?.bundles?.[0].price, { amount: 7 })
    let next = loadVocab([base, own('fee', 'total')])
    equal(g.reload?.(next), true)
    equal(frames.at(-1)?.reset, true)
    equal(frames.at(-1)?.bundles?.[0].fee, { total: 7 })
    equal(frames.at(-1)?.bundles?.[0].saved, { query: '.fee.total=7' })
    await local.apply([{ entity: { eid }, fee: { total: 8 } }])
    equal(frames.at(-1)?.bundles?.[0].fee, { total: 8 })
  } finally {
    subs.stop()
  }
})

test('code and vocabulary rules use the declaring package namespace', async () => {
  let declared = own()
  declared.$defs!.fill = {
    rule: true,
    match: '.price.amount=10, *price.amount=11',
  }
  let vocab = loadVocab([base, declared])
  let g = graph({
    vocab,
    storage: ram(vocab),
    provenance: false,
    plugins: [{
      name: 'meter',
      namespace: ns,
      rules: [{
        phase: 'rules',
        match: '.price.amount=1 *price',
        run: (row) => {
          equal(row.price, { amount: 1 })
          return { price: { amount: 2 } }
        },
      }],
    }],
  })
  let eid = mint()
  let got = await g.in(ns).apply([{ entity: { eid }, price: { amount: 1 } }])
  equal(got[0].price, { amount: 2 })
  let next = await g.in(ns).apply([{ entity: { eid }, price: { amount: 10 } }])
  equal(next[0].price, { amount: 11 })
})
