import { whole } from '@yaks/query'
import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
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

// A store holding one prepared document of `who`, and a printer that prices
// whatever `price` says, as the scheduled step would reach it.
let fixture = async (price: () => Promise<number>) => {
  let vocab = loadVocab({
    $defs: {
      ...Object.fromEntries(
        Object.entries(manifest.$defs).filter(([name, def]) =>
          name.startsWith('print_') && 'component' in def
        ),
      ),
      tool: { component: true, properties: { name: { type: 'string' } } },
      call: {
        component: true,
        properties: {
          to: { type: 'string' },
          source: { type: 'string' },
          args: { type: 'object' },
        },
      },
    },
  })
  let g = graph({ vocab, storage: ram(vocab) })
  g.install()
  let document = crypto.randomUUID()
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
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
    margin: 0,
    contact: 'printbound@yaks.app',
    now: () => '2026-12-09T15:00:00Z',
    issue: (quote: unknown) => Promise.resolve(quote),
    printer: {
      quote: async () => {
        let total = await price()
        return { currency: 'USD', subtotal: total, shipping: 0, tax: 0, total }
      },
      arrival: () =>
        Promise.resolve({ earliest: '2026-12-18', latest: '2026-12-22' }),
    },
  } as unknown as ServicePorts
  let ask = commands(ports)
  return { ask, ports, document }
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
  equal([quote.total, quote.document, quote.arrival], [3421, document, {
    earliest: '2026-12-18',
    latest: '2026-12-22',
  }])
  await assertRejects(
    () => ask('quote_status', { request: asked.id }, { ...who, person: 'b' }),
    InputError,
  )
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
