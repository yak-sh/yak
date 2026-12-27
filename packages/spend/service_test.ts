// A request read in after its day ended is tallied by the next pass, unasked.
import { equal, test } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { accountEid, listPrice } from '@yaks/model'
import { home } from '@yaks/session/files'
import { pass } from './service.ts'
import { sessionReport, tallied } from './tools.ts'
import { dayEid } from './window.ts'

let box = async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/edge',
      '@yaks/effects',
      '@yaks/secrets',
      '@yaks/doc',
      '@yaks/task',
      '@yaks/session',
      '@yaks/model',
      '@yaks/spend',
    ],
  }, ['graph'])
  await graph.apply([{ entity: { eid: 's' }, session: { id: 's' } }])
  let asked = (eid: string, now?: string, to?: string) =>
    graph.apply([{
      entity: { eid },
      entry: { session: 's' },
      ask: to ? { to } : {},
      usage: { input_tokens: 1000, output_tokens: 10 },
    }], now ? { now } : {})
  let requests = async (day: string) =>
    ((await graph.get([dayEid(day)]))[0]?.spend as { requests?: number })
      ?.requests
  let owed = async () =>
    (await graph.read('.untallied .fields=untallied.day')).map((b) =>
      (b.untallied as { day: string }).day
    )
  return { graph, asked, requests, owed }
}

test('a day read in late is owed a tally, and the next pass takes it', async () => {
  let { graph, asked, requests, owed } = await box()
  await asked('a', '2026-10-20T00:00:00.000Z')
  await asked('b', '2026-10-20T23:59:59.999Z')
  await asked('c', '2026-10-21T00:00:00.000Z')
  equal((await owed()).sort(), ['2026-10-20', '2026-10-21'])
  await pass(graph, Date.parse('2026-10-25T12:00:00Z'))
  equal([await requests('2026-10-20'), await requests('2026-10-21')], [2, 1])
  equal(await owed(), [])
})

test('a request made today owes nothing: every pass tallies today', async () => {
  let { asked, owed } = await box()
  await asked('a')
  equal(await owed(), [])
})

test('a model row with no price takes its list price when a tally meets it', async () => {
  let { graph, asked } = await box()
  let priced = async (name: string) => {
    let [{ entity }] = await graph.apply([
      { entity: { eid: '$m' }, model: { name } },
    ])
    await graph.apply([{ entity, price: null }])
    await asked(name, undefined, entity.eid)
    let unpriced = await pass(graph)
    return [(await graph.get([entity.eid]))[0].price, unpriced.length]
  }
  equal(await priced('claude-opus-4-8[1m]'), [listPrice('claude-opus-4-8'), 0])
  equal(await priced('no-such-model'), [undefined, 1])
})

test('a request to an alias is weighed at the price of the release that answered it', async () => {
  let { graph } = await box()
  let [alias, release] = await graph.apply([
    { entity: { eid: '$a' }, model: { name: 'fable' } },
    { entity: { eid: '$r' }, model: { name: 'claude-fable-5-2' } },
  ])
  await graph.apply([{
    entity: { eid: 'q' },
    entry: { session: 's' },
    ask: { to: alias.entity.eid, served: release.entity.eid },
    usage: { input_tokens: 1e6, output_tokens: 0 },
  }])
  let unpriced = await pass(graph)
  let day = new Date().toISOString().slice(0, 10)
  let spend = (await graph.get([dayEid(day)]))[0].spend as { dollars: number }
  equal([unpriced, spend.dollars], [[], listPrice('claude-fable-5-2')!.input])
})

test('a tally on demand reads the requests the graph holds at their price now', async () => {
  let { graph, asked } = await box()
  let at = '2026-11-12T08:00:00.000Z', now = Date.parse(at)
  let [model] = await graph.apply([
    {
      entity: { eid: '$m' },
      model: { name: 'm' },
      price: { input: 4000, cached: 0, output: 0 },
    },
  ])
  await asked('a', at, model.entity.eid)
  equal(
    await tallied(graph, '2026-11-12', now),
    'tallied 1 days from 2026-11-12: 1 requests, $4.00',
  )
  await graph.apply([{
    entity: model.entity,
    price: { input: 8000, cached: 0, output: 0 },
  }])
  equal(
    await tallied(graph, '2026-11-12', now),
    'tallied 1 days from 2026-11-12: 1 requests, $8.00',
  )
})

test("a request bills the plan its provider's row names, or its own", async () => {
  let { graph } = await box()
  let [claude, code, router] = await graph.apply([
    { entity: { eid: '$c' }, provider: { name: 'claude' } },
    { entity: { eid: '$k' }, provider: { name: 'claude-code', plan: '$c' } },
    { entity: { eid: '$o' }, provider: { name: 'openrouter' } },
  ])
  let billed = async (provider: string, eid: string) => {
    await graph.apply([{
      entity: { eid },
      entry: { session: 's' },
      ask: {},
      using: { provider },
      usage: { input_tokens: 1000, output_tokens: 10 },
    }])
    await pass(graph)
    let day = new Date().toISOString().slice(0, 10)
    let spend = (await graph.get([dayEid(day)]))[0].spend as {
      plans: Record<string, unknown>
    }
    return Object.keys(spend.plans)
  }
  let account = accountEid(home('claude')!)
  equal(await billed(router.entity.eid, 'r'), [])
  equal(await billed(code.entity.eid, 'k'), [account])
  equal(await billed(claude.entity.eid, 'c'), [account])
})

test("a session's report is its tally and its requests in order, each as paid", async () => {
  let { graph } = await box()
  let [m] = await graph.apply([
    {
      entity: { eid: '$m' },
      model: { name: 'm' },
      price: { input: 4, output: 20 },
    },
  ])
  let ask = (eid: string, seq: number, now: string, fresh: number) =>
    graph.apply([{
      entity: { eid },
      entry: { session: 's', seq },
      ask: { to: m.entity.eid },
      usage: { input_tokens: fresh, output_tokens: 1000 },
      context_parts: {
        parts: { input: [0, 0, fresh, 0], output: [0, 0, 0, 1000] },
      },
    }], { now, trusted: true })
  await ask('b', 2, '2026-10-21T09:30:00Z', 2000)
  await ask('a', 1, '2026-10-20T09:00:00Z', 1000)
  equal((await sessionReport(graph, 's')).split('\n'), [
    '#s s: $0.05, 2 requests, 5k tokens (0 read from cache, 0 written to it, 3k fresh, 2k generated)',
    '',
    'What the context was made of (dollars, read, written, fresh, generated):',
    '      $0.04      0      0      0     2k  output',
    '      $0.01      0      0     3k      0  input',
    '',
    'Harnesses (dollars, requests, tokens):',
    '      $0.05      2     5k  yaks harness',
    '',
    'Models (dollars, requests, tokens):',
    '      $0.05      2     5k  m',
    '',
    'Requests (UTC, dollars, read, written, fresh, generated, model, account):',
    '  10-20 09:00:00   $0.02      0      0     1k     1k  m  by the token',
    '  10-21 09:30:00   $0.03      0      0     2k     1k  m  by the token',
  ])
})

test('a session that made no requests is reported as having none', async () => {
  let { graph } = await box()
  equal(await sessionReport(graph, 's'), '#s s: no requests')
})

test('OpenAI bills the Codex plan until a key kept as a secret pays by the token', async () => {
  let { graph } = await box()
  let [, openai] = await graph.apply([
    { entity: { eid: '$x' }, provider: { name: 'codex' } },
    { entity: { eid: '$o' }, provider: { name: 'openai', plan: '$x' } },
  ])
  await graph.apply([{
    entity: { eid: 'q' },
    entry: { session: 's' },
    ask: {},
    using: { provider: openai.entity.eid },
    usage: { input_tokens: 1000, output_tokens: 10 },
  }])
  let plans = async () => {
    await pass(graph)
    let day = new Date().toISOString().slice(0, 10)
    let spend = (await graph.get([dayEid(day)]))[0].spend as {
      plans: Record<string, unknown>
    }
    return Object.keys(spend.plans)
  }
  equal(await plans(), [accountEid(home('codex')!)])
  await graph.apply([{
    entity: { eid: '$k' },
    secret: { name: 'OPENAI_API_KEY', value: 'vault-key-123' },
  }])
  equal(await plans(), [])
})
