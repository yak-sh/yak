// Which release a model family's turn is asked of: the newest priced one the
// platform catalogues, the one a continuation began on, and none for a
// release an app names itself.
import { assertRejects } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { listPrice, ModelError } from '@yaks/model'
import { equal, test } from '@yaks/testing'
import {
  families,
  familyChoice,
  familyOutput,
  modelFamilies,
} from './app-models.ts'

let OLD = 'gpt-6.3-astra', NEXT = 'gpt-6.10-astra'
let eid = (name: string) => identityEid('model', [name])
let row = (name: string, more: Record<string, Comp> = {}): Bundle => ({
  entity: { eid: eid(name) },
  model: { name, vendor: 'openai' },
  ...more,
})
let price = { input: 12, output: 48 }
// What Vertex AI lists of its own (@yaks/vertex-ai `catalogue`).
let vertex = [
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'veo-3.1-generate-001',
  'veo-3.1-fast-generate-001',
  'veo-3.1-lite-generate-001',
].map((name) => ({ name, price }))

// A store holding `held`, over a platform catalogue of `catalogued`: which
// release a turn using `name` is asked of, after `prior` where it continues,
// and what it is asked to write where that is not text.
let chosen = async (
  name: string,
  { catalogued = [] as Bundle[], held = [] as Bundle[], ...more }: {
    catalogued?: Bundle[]
    held?: Bundle[]
    provider?: string
    prior?: Bundle
  } = {},
) => {
  let choose = familyChoice({
    address: () => Promise.resolve(new Map()),
    get: (eids) => held.filter((b) => eids.includes(b.entity.eid)),
    apply: (rows) => rows,
  }, {
    catalog: () => Promise.resolve(catalogued),
    media: (provider) => Promise.resolve(provider == 'vertex-ai' ? vertex : []),
  })
  let using = {
    model: eid(name),
    ...more.provider ? { provider: more.provider } : {},
  }
  let picked = await choose(using, row(name), more.prior)
  let made = picked?.listing.modalities
  return picked &&
    [
      (picked.row.model as Comp).name,
      picked.listing.price ?? null,
      ...made ? [made] : [],
    ]
}

test("a family's turn is asked of its newest priced release", async () => {
  equal(await chosen('astra'), [OLD, listPrice(OLD)])
  equal(await chosen('astra', { catalogued: [row(NEXT, { price })] }), [
    NEXT,
    price,
  ])
  equal(await chosen('astra', { catalogued: [row(NEXT)] }), [
    OLD,
    listPrice(OLD),
  ])
})

test('a continuation stays on the release its ask began on', async () => {
  let prior = {
    entity: { eid: 'asked' },
    using: { model: eid('astra') },
    ask: { to: eid(OLD) },
  }
  equal(
    await chosen('astra', {
      catalogued: [row(NEXT, { price })],
      held: [row(OLD, { price: listPrice(OLD)! })],
      prior,
    }),
    [OLD, listPrice(OLD)],
  )
})

test('a release named for itself is no family, and a family keeps its provider', async () => {
  equal(await chosen(OLD, { catalogued: [row(NEXT, { price })] }), undefined)
  await assertRejects(
    () => chosen('astra', { provider: identityEid('provider', ['vertex-ai']) }),
    ModelError,
    'astra is served by openai',
  )
})

test('every text family has a priced release of its own', async () => {
  for (let family of modelFamilies.filter((f) => familyOutput(f) == 'text')) {
    let [release, cost] = (await chosen(family))!
    equal([family, families[family][1].test(String(release)), !!cost], [
      family,
      true,
      true,
    ])
  }
})

test("a family passes over another's releases and its own variants", async () => {
  let pro = row('gpt-6.20-luna-pro', { price })
  let terra = row('gpt-6.20-terra', { price })
  let luna = row('gpt-6.10-luna', { price })
  equal(await chosen('luna', { catalogued: [pro, terra, luna] }), [
    'gpt-6.10-luna',
    price,
  ])
})

test("each Gemini family is asked of its own line's newest release", async () => {
  let picked = async (family: string) => (await chosen(family))![0]
  equal(await picked('gemini-carbon'), 'gemini-4-carbon')
  equal(await picked('gemini-neon'), 'gemini-4-neon')
  equal(await picked('gemini-hydrogen'), 'gemini-4-hydrogen')
  equal(await picked('gemini'), 'gemini-3.8-flash')
})

test("each Veo family is asked of its own line's newest release, for video", async () => {
  equal(await chosen('veo'), ['veo-3.1-generate-001', price, ['video']])
  equal((await chosen('veo-fast'))![0], 'veo-3.1-fast-generate-001')
  equal((await chosen('veo-lite'))![0], 'veo-3.1-lite-generate-001')
})
