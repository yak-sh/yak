// Queued work starts by itself only on an account about to lose plan use.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { identityEid, mint } from '@yaks/graph'
import { link } from '@yaks/edge'
import { accountEid } from '@yaks/model'
import { Fault } from './call.ts'
import { fill, gate, READY, ready } from './fill.ts'
import { bare } from './testing.ts'

const NOW = Date.parse('2026-11-14T00:00:00Z')
let claude = identityEid('provider', ['claude'])
let account = accountEid('/u/.claude')
let models = { opus: 'strong', haiku: 'small', fable: 'frontier' }

let reading = (window: number, used: number, resets: string, model?: string) =>
  ({
    entity: { eid: mint() },
    rate_limit: {
      provider: claude,
      account,
      window,
      used,
      resets,
      at: '2026-11-13T23:59:00Z',
      ...model
        ? { model }
        : { overage: false, overage_at: '2026-11-13T23:59:00Z' },
    },
  }) as Bundle

// A box whose one account's week resets at `resets`, its five hours at
// `hours` percent, with these tasks on the ready board.
let box = (
  tasks: Bundle[],
  { resets = '2026-11-14T05:00:00Z', hours = 10 } = {},
) => {
  let project = mint()
  let g = bare([
    {
      entity: { eid: claude },
      provider: { name: 'claude', transport: 'process' },
    },
    {
      entity: { eid: account },
      account: { home: '/u/.claude', provider: claude, offered: true },
    },
    ...Object.entries(models).flatMap(([name, grade]) => {
      let eid = identityEid('model', [name])
      return [{ entity: { eid }, model: { name, grade } }, {
        ...link(claude, 'serves', eid),
        serves: { name },
      }]
    }),
    reading(10080, 20, resets),
    reading(10080, 0, resets, identityEid('model', ['fable'])),
    reading(300, hours, '2026-11-14T02:00:00Z'),
    { entity: { eid: project }, project: {} },
    {
      entity: { eid: READY },
      board: { query: '.task.status=open !claim .order=filed.priority' },
      filed: { project },
    },
    ...tasks,
  ])
  let calls: Record<string, unknown>[] = []
  let pass = (thin = 0, refuse = false) =>
    fill(g, (by) => (tool, args) => {
      if (refuse) return Promise.reject(new Fault('account', 'full'))
      calls.push({ tool, by, task: args.task, tier: args.tier })
      // As `session_spawn` does, the run claims its task.
      let session = mint()
      return Promise.resolve(g.apply([
        { entity: { eid: session }, session: { task: String(args.task) } },
        { entity: { eid: String(args.task) }, claim: { session } },
      ], { trusted: true }))
    }, {
      thin,
      now: () => NOW,
      usage: () => Promise.resolve([]),
      room: () => Promise.resolve({ available: 2 ** 40, pressure: 0 }),
    })
  return { g, calls, pass, project }
}
let task = (eid: string, priority: number, more = {}): Bundle => ({
  entity: { eid },
  task: {},
  doc: { title: eid },
  filed: { priority },
  ...more,
})

test('the first ready task starts on a week about to be lost, as its board’s project', async () => {
  let a = mint(), b = mint()
  let { calls, pass, project } = box([task(b, 2), task(a, 1)])
  equal(await pass(), a)
  equal(calls, [{
    tool: 'session_spawn',
    by: project,
    task: a,
    tier: 'strong',
  }])
  equal(await pass(0, true), undefined)
})

test('nothing starts while no week is being lost, or near the five-hour cap', async () => {
  let row = [task(mint(), 1)]
  equal(await box(row, { resets: '2026-11-18T00:00:00Z' }).pass(), undefined)
  equal(await box(row, { hours: 95 }).pass(), undefined)
})

test('a pass that may start nothing says why', async () => {
  let why = async (o: Parameters<typeof box>[1], ioPressure = 0) =>
    (await gate(box([], o).g, {
      now: () => NOW,
      usage: () => Promise.resolve([]),
      room: () =>
        Promise.resolve({ available: 2 ** 40, pressure: 0, ioPressure }),
    })).why
  equal(await why({}), undefined)
  equal(await why({}, 25), 'disk I/O pressure is 25%, its limit 20%')
  equal(
    await why({ hours: 95 }),
    'the five hours of .claude are nearly used, until they reset',
  )
  equal(
    await why({ resets: '2026-11-18T00:00:00Z' }),
    'no account is about to lose plan use',
  )
})

test('a task that waits on open work or already ran is not ready', async () => {
  let done = mint(), open = mint(), free = mint(), waits = mint(), ran = mint()
  let { g } = box([
    task(done, 1, { completed: { at: '2026-11-01T00:00:00Z' } }),
    task(open, 5),
    task(free, 2),
    link(free, 'requires', done),
    task(waits, 3),
    link(waits, 'requires', open),
    task(ran, 4),
    { entity: { eid: mint() }, session: { task: ran } },
  ])
  equal((await ready(g))?.map((b) => b.entity.eid), [free, open])
})

test('a thin queue gets one planning run per burn', async () => {
  let a = mint()
  let { calls, pass } = box([task(a, 1)])
  let plan = await pass(5)
  equal(plan == a, false)
  await pass(5)
  await pass(5)
  equal(calls.map((c) => c.task), [plan, a])
})
