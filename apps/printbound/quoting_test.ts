import { whole } from '@yaks/query'
import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { idDoc } from '@yaks/id/vocab'
import { toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { executionComputed } from '@yaks/tools/state'
import { commands, quoteStep, type ServicePorts } from './service.ts'
import { InputError } from './refusal.ts'
import { ProviderError } from './lulu.ts'
import manifest from './vocab.json' with { type: 'json' }

let who = {
  person: crypto.randomUUID(),
  source: crypto.randomUUID(),
  seller: crypto.randomUUID(),
}
let address = {
  name: 'Ada',
  street1: '1 Elm St',
  city: 'Sturgis',
  state_code: 'MI',
  country_code: 'US',
  postcode: '49091',
  phone_number: '269-555-0142',
}

// The app's whole manifest with every rule it declares, as its store runs
// them, so a rule that cannot join refuses here as it does there. `order` is
// the platform's paid order, as the payment rule reads it.
let vocab = loadVocab([toolsDoc, kernelDoc, provenanceDoc, idDoc, {
  $defs: {
    order: {
      component: true,
      properties: { quote: { type: 'string', ref: 'entity' } },
    },
  },
}, manifest as VocabDoc], [kernelKeywords])
let declared = Object.entries(manifest.$defs).flatMap(([name, def]) =>
  'rule' in def && def.rule && 'match' in def
    ? [{ name, match: String(def.match) }]
    : []
)

// A store holding one prepared hardcover of `who`, and a printer that prints
// a copy for whatever `price` says and ships it for $5.69 plus $1.50 tax, as
// the scheduled step would reach it.
let fixture = async (price: () => Promise<number>) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
    plugins: [{ name: 'printbound', declared }],
  })
  g.install()
  let document = crypto.randomUUID()
  await g.apply([{
    entity: { eid: toolEid('print_quote_step') },
    tool: { name: 'print_quote_step' },
  }, {
    entity: { eid: document },
    print_preparation: { person: who.person, source: who.source },
    print_document: {
      manifest: {
        title: 'Amelia’s Christmas Ballet',
        revision: 'r',
        specification: { id: 'hardcover', sku: 'hardcover-sku' },
        interior: { blob: 'i', hash: 'i', pages: 32 },
        cover: { blob: 'c', hash: 'c', pages: 1 },
        pages: [],
      },
    },
  }])
  let store = {
    async fetch(path: string, init?: RequestInit) {
      let url = new URL(path, 'https://fixture.invalid')
      return Response.json(
        url.pathname === '/query'
          ? await g.read(whole(url.searchParams.get('q')!))
          : await g.apply(JSON.parse(String(init?.body)).entities),
      )
    },
  }
  let ports = {
    store,
    preview: false,
    pricing: { margin: 2000, hardcover: 4999 },
    contact: 'printbound@yaks.app',
    now: () => '2026-12-09T15:00:00Z',
    issue: (quote: unknown) => Promise.resolve(quote),
    printer: {
      quote: async (print: { quantity: number }) => {
        let print_cost = await price() * print.quantity, shipping = 569
        return {
          currency: 'USD',
          subtotal: print_cost + shipping,
          shipping,
          tax: 150,
          total: print_cost + shipping + 150,
        }
      },
      arrival: () =>
        Promise.resolve({ earliest: '2026-12-18', latest: '2026-12-22' }),
    },
  } as unknown as ServicePorts
  let ask = commands(ports)
  return { ask, ports, document, g }
}

let order = (document: string, extra = {}) => ({
  document,
  quantity: 1,
  shipping: 'EXPRESS',
  address,
  ...extra,
})

test('a studio quote is priced by the scheduled step and read back with its delivery dates', async () => {
  let { ask, ports, document } = await fixture(() => Promise.resolve(3421))
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  equal(await ask('quote_status', { request: asked.id }, who), {
    id: asked.id,
    pending: true,
  })
  await quoteStep(ports, asked.id)
  let quote = await ask('quote_status', { request: asked.id }, who) as {
    total: number
    document: string
    arrival: object
  }
  equal([quote.total, quote.document, quote.arrival], [
    5499 + 569 + 150,
    document,
    {
      earliest: '2026-12-18',
      latest: '2026-12-22',
    },
  ])
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, { ...who, person: 'b' }),
    InputError,
  )
})

// T-6666, 2026-12-09: a book sells for Lulu's print cost plus $20 an order,
// rounded up to the next .99, and a hardcover never under $49.99 a copy;
// shipping and tax are added at cost.
test('a quote prices the book as print cost plus the margin, at .99, above the hardcover floor', async () => {
  for (
    let [cost, quantity, subtotal] of [
      [3421, 1, 5499],
      [3499, 1, 5499],
      [3500, 1, 5599],
      [1860, 1, 4999],
      [1860, 2, 9998],
      [4000, 2, 10099],
    ]
  ) {
    let { ask, ports, document } = await fixture(() => Promise.resolve(cost))
    let asked = await ask(
      'quote_request',
      order(document, { quantity }),
      who,
    ) as {
      id: string
    }
    await quoteStep(ports, asked.id)
    let quote = await ask('quote_status', { request: asked.id }, who) as {
      subtotal: number
      total: number
    }
    equal([quote.subtotal, quote.total], [subtotal, subtotal + 569 + 150])
  }
})

test('a studio quote refuses an incomplete address before anything is scheduled', async () => {
  let { ask, document } = await fixture(() => Promise.resolve(1))
  await assertRejects(
    () =>
      ask('quote_request', order(document, { address: { name: 'Ada' } }), who),
    InputError,
  )
})

test('a printer refusal ends the studio quote with its reason', async () => {
  let { ask, ports, document } = await fixture(() =>
    Promise.reject(new ProviderError('Lulu could not reach that address'))
  )
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  await quoteStep(ports, asked.id)
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, who),
    InputError,
    'Lulu could not reach that address',
  )
})

test('a pricing step that fails unexpectedly ends the studio quote with words to retry', async () => {
  let { ask, g, document } = await fixture(() => Promise.resolve(1))
  let asked = await ask('quote_request', order(document), who) as {
    id: string
  }
  let [{ print_quoting }] = await g.read(whole(`.entity.eid=${asked.id}`))
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
    output: { source: (print_quoting as { call: string }).call },
    exception: { type: 'Error', value: 'Worker exceeded CPU time limit.' },
  }], { trusted: true })
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, who),
    InputError,
    'PrintBound could not price this just now. Request the quote again.',
  )
})
