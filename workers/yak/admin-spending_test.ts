// The admin's Spending page (@yaks/admin/admin-spending, @yaks/spend/ui):
// each day's dollars by source and by who covered them, as the directory's
// spend rule keeps them, and each conversation and piece of a request as the
// space's Operator recorded them; for the admin alone.

import { receive } from '@yaks/operator/operator-receive'
import { test } from '@yaks/testing'
import { searchLists } from '@yaks/ux/search'
import { bindSort } from '@yaks/ux/sort'
import type { Bundle } from '@yaks/graph'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { answer } from './admin.ts'
import { directoryOf, META } from './directory.ts'
import { platform } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { COOKIE } from '@yaks/platform/cookie'
import { sign } from '@yaks/identity/token'
import { monthOf } from '@yaks/billing/meter'
import { receiptEid } from '@yaks/billing/model-spend'

let operatorService = await hostedOperatorService()

let p = platform('admin-spending', { SESSION_SECRET: 'secret' })
let dir = directoryOf(p.env.STORE)
let [jeff, root, eid] = [0, 0, 0].map(() => crypto.randomUUID())
let as = (person: string) => ({ 'x-yak-person': person, 'x-yak-role': 'owner' })
let kernel = { ...as(root), 'x-yak-kernel': '1' }
await dir.apply({
  entities: [
    {
      entity: { eid: jeff },
      person: {},
      doc: { title: 'Jeff' },
      email: { address: 'jeff@example.com' },
    },
    { entity: { eid: root }, person: {}, doc: { title: 'Root' } },
    { entity: { eid }, space: { slug: 'clerk', store: 'clerk' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: jeff, space: eid, role: 'owner' },
    },
  ],
}, as(jeff))
await dir.apply({
  entities: [{
    entity: { eid: crypto.randomUUID() },
    member: {
      person: root,
      space: (await dir.space(META.space))!.eid,
      role: 'owner',
    },
  }],
}, kernel)

// What the space spent, as every paid call adds it (model-spend.ts): the
// Operator's model and a call's voice, on a free space the platform covers.
let month = monthOf(new Date())
for (let spend of [{ models: 0.5, source: 'anthropic' }, { realtime: 0.25 }]) {
  await dir.apply({
    entities: [{ entity: { eid }, spend: { month, ...spend } }],
  }, kernel)
}

let service = operatorService(
  p.env,
  { person: root, role: 'owner', space: eid, administrative: true },
  operatorModel(() =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: 'test-model',
      items: [{ kind: 'assistant', text: 'Posted.' }],
      cost: 0.0005,
    })
  ),
)
p.env.BUILDER = service.binding
await receive(
  service.store,
  { space: eid, person: jeff, channel: 'chat' },
  'Post the meeting.',
)
await service.drain()

let cookies = Object.fromEntries(
  await Promise.all([jeff, root].map(async (person) => [
    person,
    `${COOKIE}=${await sign({ person, space: null, exp: 4e9 }, 'secret')}`,
  ])),
)
let get = async (path: string, person = root) => {
  let out = (await answer(
    new Request(`https://yaks.app${path}`, {
      headers: { cookie: cookies[person] },
    }),
    p.env,
    path,
    dir,
  ))!
  return { status: out.status, document: parseHTML(await out.text()).document }
}
let texts = (d: ParentNode, s: string) =>
  [...d.querySelectorAll(s)].map((e) => e.textContent?.trim())
// Each table's rows, a row its cells' words.
let tables = (d: ParentNode) =>
  [...d.querySelectorAll('.Table')].map((t) =>
    [...t.querySelectorAll('.Table_Row')].map((r) =>
      texts(r, '.Table_Heading, .Table_Cell')
    )
  )

// What the box read of Google's billing: fast enough to run out early.
await dir.apply({
  entities: [{
    entity: { eid: '$reading' },
    credit_reading: {
      provider: 'google-cloud',
      through: '2026-12-25',
      used: 5000,
      rate: 100,
      services: [{ name: 'Compute Engine', dollars: 4990 }],
    },
  }],
}, kernel)

let page = await get('/admin/spending')
let [sources, operator, people, spaces, top, runs, fixed] = tables(
  page.document,
)

test('the spending page says what each day spent, by source and by who covered it', () => {
  assertEquals(page.status, 200)
  let facts = Object.fromEntries(
    [...page.document.querySelectorAll('.Pairs_Row')].map((
      f,
    ) => [
      f.querySelector('dt')!.textContent,
      f.querySelector('dd')!.textContent,
    ]),
  )
  assertEquals(facts['30 days, with holds'], '$0.75')
  assertEquals(facts['Given by the platform'], '$0.75 (100%)')
  // The Operator's own request, held and settled through the directory,
  // under the provider it asked.
  assertEquals(sources.slice(1).map((r) => r.slice(0, 4)), [
    ['Anthropic', '$0.50', '$0.50', '$0.50'],
    ['Voice', '$0.25', '$0.25', '$0.25'],
    ['Workers AI', '$0.0005', '$0.0005', '$0.0005'],
  ])
  assertEquals(operator.slice(1).map((r) => r.slice(0, 2)), [
    ['Workers AI', '$0.0005'],
  ])
})

test('provider grants show dated balances and their daily spend rates', () => {
  let openai = [...page.document.querySelectorAll('h3')].find((h) =>
    h.textContent == 'OpenAI'
  )?.closest('.Card')
  assertEquals(texts(openai!, 'dt, dd'), [
    'Grant',
    '$30,000.00',
    'Ends',
    '2027-11-05',
    'Grant used',
    '$101.17',
    'Grant left',
    '$29,898.83',
    'Average spend per day',
    '$4.05',
    'Balance read on',
    '2026-11-30',
    'Recorded spend, 30 days',
    '$0.00',
    'Of it, given by the platform',
    '$0.00',
  ])
})

test('the Google Cloud card shows its billed balance, costs and early end', () => {
  let card = [...page.document.querySelectorAll('h3')].find((h) =>
    h.textContent == 'Google Cloud'
  )!.closest('.Card')!
  let said = texts(card, 'dt, dd')
  let fact = (name: string) => said[said.indexOf(name) + 1]
  assertEquals(fact('Grant used'), '$5,000.00')
  assertEquals(fact('Grant left'), '$20,000.00')
  assertEquals(fact('Billed through'), '2026-12-25')
  assertEquals(fact('Compute Engine cost'), '$4,990.00')
  assertStringIncludes(card.textContent!, 'runs out on 2027-07-13')
})

// The page as ElevenLabs answers its subscription read with `res`.
let elevenlabs = async (res: Response) => {
  let real = globalThis.fetch
  globalThis.fetch = (input, init) =>
    String(input).endsWith('/v1/user/subscription')
      ? Promise.resolve(res)
      : real(input, init)
  p.env.ELEVENLABS_API_KEY = 'test-key'
  try {
    let { document } = await get('/admin/spending')
    return [...document.querySelectorAll('h3')]
      .find((h) => h.textContent == 'ElevenLabs')!.closest('.Card')!
      .textContent!
  } finally {
    globalThis.fetch = real
    delete p.env.ELEVENLABS_API_KEY
  }
}
let refusedCard = await elevenlabs(Response.json({
  detail: {
    status: 'missing_permissions',
    message: 'The API key is missing the permission user_read.',
  },
}, { status: 401 }))
let readCard = await elevenlabs(Response.json({
  tier: 'scale',
  character_count: 1000,
  character_limit: 5000,
}))

test('the ElevenLabs card shows its balance, or why it could not be read', () => {
  assertStringIncludes(
    refusedCard,
    'answered 401: The API key is missing the permission user_read.',
  )
  assertStringIncludes(readCard, '4,000')
  assertEquals(readCard.includes('could not be read'), false)
})

// T-4174: each person's work, wherever they did it, and what no person
// started apart; the space's own budget pays for both.
test('the spending page says what each person’s own work spent', () => {
  assertEquals(people.slice(1).map((r) => r.slice(0, 2)), [
    ['No person’s work', '$0.75'],
    ['Jeff', '$0.0005'],
  ])
  let jeffs = [...page.document.querySelectorAll('.Table a')]
    .find((a) => a.textContent == 'Jeff')
  assertEquals(jeffs?.getAttribute('href'), `/admin/${jeff}`)
})

test('the top spaces and conversations each open on their page', () => {
  assertEquals(spaces.slice(1), [['clerk', 'Free', '$0.75', '$0.75']])
  assertEquals(top.slice(1).map((r) => r.slice(0, 3)), [
    ['Conversation with Jeff', 'clerk', '$0.0005'],
  ])
  let open = [...page.document.querySelectorAll('.Table a')]
    .find((a) => a.textContent == 'Conversation with Jeff')!
  assertEquals(
    open.getAttribute('href'),
    `/admin/${eid}/operator/${rootOf(eid, jeff)}`,
  )
})

test('every conversation says its cost, requests and tokens, newest first', () => {
  assertEquals(runs[0].slice(0, 8), [
    'Conversation or helper',
    'Space',
    'Settled cost',
    'Request attempts',
    'Input',
    'Cached',
    'Output',
    'Wall time',
  ])
  assertEquals(runs[1].slice(0, 7), [
    'Conversation with Jeff',
    'clerk',
    '$0.0005',
    '1',
    '500',
    '0',
    '0',
  ])
})

test('what each request carries is listed piece by piece', () => {
  // The fixed part's tokens, shared among its pieces by their sizes: the
  // tool list and the persona each a group, carried by the one request.
  assertEquals(fixed[0][0], 'The fixed part')
  for (let group of ['The tool list (', 'The persona (']) {
    let line = fixed.find((r) => r[0]!.startsWith(group))
    assertEquals(line?.[2], '1', group)
  }
})

let theirs = await get('/admin/spending', jeff)
test('nobody but the admin reads it', () => {
  assertEquals(theirs.status, 404)
})

// The page folds helpers after its first five into a remainder. An audit
// retains each one, with its direct parent and its own recorded cost.
let helpers = Array.from({ length: 6 }, () => crypto.randomUUID())
let helperAsks = helpers.map(() => crypto.randomUUID())
let helperCalls = helpers.map(() => crypto.randomUUID())
let conversation = rootOf(eid, jeff)
let model = crypto.randomUUID()
await service.store.g.apply(
  helperCalls.map((eid, i) => ({
    entity: { eid },
    entry: { session: conversation },
    call: {
      to: model,
      args: { prompt: `Check helper ${i}\nReport what changed.` },
    },
  })),
  { trusted: true },
)
await service.store.g.apply(
  helpers.flatMap((session, i) => [
    {
      entity: { eid: session },
      session: {},
      spawned: {
        parent: i ? helpers[i - 1] : conversation,
        call: helperCalls[i],
      },
    },
    {
      entity: { eid: helperAsks[i] },
      entry: { session },
      ask: { to: model },
      usage: { input_tokens: 10, output_tokens: 1 },
      ...i ? { cost: { dollars: i } } : {},
    },
  ]),
  { trusted: true },
)
let [compaction, source, summary, unrelated, queued] = helpers.slice(0, 5).map(
  () => crypto.randomUUID(),
)
let uncertain = crypto.randomUUID()
await service.store.g.apply([
  {
    entity: { eid: uncertain },
    entry: { session: helpers[1] },
    ask: { to: model },
  },
  { entity: { eid: queued }, session: {}, spawned: { parent: conversation } },
  { entity: { eid: source }, call: { to: model, source: helperAsks[5] } },
  { entity: { eid: compaction }, session: { source } },
  {
    entity: { eid: summary },
    entry: { session: compaction },
    ask: { to: model },
    cost: { dollars: 0.25 },
    usage: { input_tokens: 20, output_tokens: 2 },
  },
  { entity: { eid: unrelated }, session: {} },
  {
    entity: { eid: crypto.randomUUID() },
    entry: { session: unrelated },
    ask: { to: model },
    cost: { dollars: 99 },
  },
], { trusted: true })
await dir.apply({
  entities: [
    { entity: { eid: receiptEid(helperAsks[0]) }, cost: { dollars: 0.5 } },
    {
      entity: { eid: receiptEid(uncertain) },
      model_reservation: { space: eid, month, what: 'models', dollars: 0.75 },
    },
  ],
}, kernel)
let audit = async (person: string) => {
  let path = `/admin/${eid}/operator`
  return (await answer(
    new Request(
      `https://yaks.app${path}?format=json&conversation=${conversation}`,
      {
        headers: { cookie: cookies[person] },
      },
    ),
    p.env,
    path,
    dir,
  ))!
}
let exported = await audit(root)
let spending = await exported.json()
let denied = await audit(jeff)
let summaryPage = await get(`/admin/${eid}/operator/${compaction}`)
test('the admin reads every helper’s cost, lineage and standing as structured spending', () => {
  assertEquals(exported.status, 200)
  assertEquals(denied.status, 404)
  assertEquals(summaryPage.status, 200)
  assertEquals(
    summaryPage.document.querySelector('.Desk_Head h1')?.textContent,
    'Context summary',
  )
  let [run] = spending.runs
  assertEquals([run.turns, run.unpriced, run.helpers.length], [9, 2, 7])
  assertEquals(run.cost.toFixed(4), '15.2505')
  assertEquals(run.settled.toFixed(4), '15.7505')
  assertEquals([run.held, run.unsettled], [0.75, 1])
  assertEquals(spending.runs.length, 1)
  assertEquals(spending.requests.length, 9)
  assertEquals(
    spending.requests.some((r: { entity: { eid: string } }) =>
      r.entity.eid == summary
    ),
    true,
  )
  assertEquals(
    spending.requests.every((r: Record<string, unknown>) => !r.context_parts),
    true,
  )
  let bySession = new Map(
    run.helpers.map((h: Record<string, unknown>) => [h.session, h]),
  )
  assertEquals((bySession.get(queued) as Record<string, unknown>).turns, 0)
  for (let [i, session] of helpers.entries()) {
    let helper = bySession.get(session) as Record<string, unknown>
    assertEquals(helper.parent, i ? helpers[i - 1] : conversation)
    assertEquals(helper.title, `Check helper ${i}`)
    assertEquals(helper.cost, i == 5 ? 5.25 : i)
    assertEquals(helper.turns, i == 5 || i == 1 ? 2 : 1)
    assertEquals(helper.unpriced, i < 2 ? 1 : 0)
    assertEquals(typeof helper.status, 'string')
  }
})

await dir.apply({
  entities: [
    { slug: 'paying-plus', plan: { tier: 'plus' } },
    { slug: 'paying-pro', plan: { tier: 'pro' } },
    { slug: 'granted', comped: { until: '2099-01-01T00:00:00Z' } },
    { slug: 'yourname' },
  ].map(({ slug, ...parts }) => ({
    entity: { eid: crypto.randomUUID() },
    space: { slug, store: slug },
    spend: { month, models: 1 },
    ...parts,
  })),
}, kernel)
let bot = crypto.randomUUID()
await dir.apply({
  entities: [
    {
      entity: { eid: bot },
      person: {},
      email: { address: 'spending@bot.yak.sh' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      member: {
        person: bot,
        space: (await dir.space('granted'))!.eid,
        role: 'owner',
      },
    },
  ],
}, kernel)
let plansPage = await get('/admin/spending')
let plans = new Map(
  [...plansPage.document.querySelectorAll('.Table_Row')]
    .filter((r) =>
      r.querySelector('a')?.getAttribute('href')?.startsWith('/admin/')
    )
    .map((r) => {
      let cells = [...r.querySelectorAll('.Table_Cell')]
      return [cells[0].textContent, cells[1]]
    }),
)

test('spending shows effective plan names and distinguishes grants from payment', () => {
  assertEquals(plansPage.status, 200)
  assertEquals(plans.get('clerk')?.textContent, 'Free')
  assertEquals(plans.get('paying-plus')?.textContent, 'Plus')
  assertEquals(plans.get('paying-pro')?.textContent, 'Pro')
  assertEquals(plans.get('paying-plus')?.getAttribute('title'), null)
  for (let slug of ['granted', 'yourname']) {
    assertEquals(plans.get(slug)?.textContent, 'Plus')
    assertEquals(
      plans.get(slug)?.getAttribute('title'),
      `${slug == 'granted' ? 'Test space. ' : ''}Plan granted without payment`,
    )
  }
})

// Exercise the HTML answered by the admin door with the shared browser binding.
let choices = new Map<string, Bundle>()
let unbind = bindSort(page.document, {
  read: (eid) => choices.get(eid),
  write: (b) => {
    choices.set(b.entity.eid, b)
  },
})
let sourceTable = page.document.querySelector('.Table')!
let moneyHead = sourceTable.querySelectorAll<HTMLButtonElement>('button')[1]
moneyHead.click()
await Promise.resolve()
let cheapFirst = texts(
  sourceTable,
  '[data-sort-values] .Table_Cell:first-child',
)
let direction = moneyHead.parentElement!.getAttribute('aria-sort')
moneyHead.click()
await Promise.resolve()
let costlyFirst = texts(
  sourceTable,
  '[data-sort-values] .Table_Cell:first-child',
)
unbind()
test('searching spending narrows the sorted rows and clearing keeps their order', () => {
  let doc = page.document
  searchLists(doc)
  let field = doc.querySelector<HTMLInputElement>(
    '.Frame_Bar input[type=search]',
  )!
  let type = (words: string) => {
    field.value = words
    field.dispatchEvent(new doc.defaultView!.Event('input', { bubbles: true }))
    return texts(
      sourceTable,
      '[data-sort-values]:not([hidden]) .Table_Cell:first-child',
    )
  }
  assertEquals(type('voic'), ['Voice'])
  assertEquals(type(''), costlyFirst)
})
test('the admin spending HTML sorts its recorded source costs through accessible headers', () => {
  assertEquals(cheapFirst, ['Workers AI', 'Voice', 'Anthropic'])
  assertEquals(costlyFirst, ['Anthropic', 'Voice', 'Workers AI'])
  assertEquals(direction, 'ascending')
  assertEquals(
    page.document.querySelectorAll('.Table_Heading button').length > 20,
    true,
  )
  assertEquals(
    [...page.document.querySelectorAll('script[src]')].some((s) =>
      s.getAttribute('src')!.includes('_sort.')
    ),
    true,
  )
})
