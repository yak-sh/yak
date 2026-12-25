import { equal, ok, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { ram } from '@yaks/ram'
import * as names from '@yaks/serving/interaction'
import { reportInteractions } from '@yaks/tracker/interaction-report'
import { interactionSummary, phases } from '@yaks/timing/interaction'
import { options, platform, store, vocab } from './core.ts'
import { batch, consume } from './queue.ts'

// A second into this minute: a warning older than the digest's chart is
// cleared against the clock (@yaks/tracker/group `faded`).
let now = Math.floor(Date.now() / 60_000) * 60_000 + 1_000
let g = store(ram(vocab, options), { sink: () => {}, store: platform })
let point = (target: string, ms: number) => ({
  page: 'home',
  target,
  ms,
  ...phases(ms, 2, 110, 4),
})
let send = async (points: unknown[]) => {
  let kept: Bundle[][] = []
  let req = new Request('https://yaks.app/api/interaction', {
    method: 'POST',
    body: JSON.stringify({ id: crypto.randomUUID(), at: now, points }),
  })
  let res = await reportInteractions(req, {
    names,
    now: () => now,
    sink: (rows) => void kept.push(rows),
    failed: (err) => {
      throw err
    },
  })
  equal(res.status, 204)
  return kept
}

let fast = await send([point('open-gallery', 8), point('open-gallery', 16)])
let slow = await send([
  point('open-gallery', 100),
  point('open-gallery', 145),
  point('open-gallery', 230),
  point('open-pricing', 26),
])
let mixed = [...fast, ...slow, ...slow]
let ack = 0
await consume(
  mixed.map((body) => ({
    body,
    ack: () => ack++,
    retry: () => {
      throw Error('interaction batch unexpectedly retried')
    },
  })),
  (scope) => {
    equal(scope, platform)
    return g
  },
  (error) => Promise.reject(error),
  (_, error) => Promise.reject(error),
)
await g.drain()

test('a browser batch records exact thresholds, and a slow sample opens no bug however slow', async () => {
  equal(batch(fast[0]).scope, platform)
  equal(ack, 3)
  let timing = interactionSummary(await g.graph.read('.timing *'))
  equal([timing.n, timing.under16, timing.under100], [6, 1, 3])
  equal(timing.kinds.map((p) => [p.name, p.max]), [
    ['home → open-gallery', 230],
    ['home → open-pricing', 26],
  ])
  let bugs = await g.bugs()
  equal(bugs.length, 0)
  let occurrences = await g.graph.read('.error *')
  let filed = ({ error }: Bundle) =>
    `${(error as Comp).level} ${!!(error as Comp).bug}`
  equal(occurrences.map(filed).sort(), ['warning false', 'warning false'])
  for (let { error } of occurrences) {
    let tags = (error as Comp).tags as Comp
    equal([tags.page, tags.target, tags.server, tags.render, tags.input], [
      'home',
      'open-gallery',
      110,
      4,
      2,
    ])
  }
})

test('the platform digest includes interactions from its tracker store', async () => {
  await g.digest('test@example.test', now + 60_000)
  let [mail] = await g.graph.read('.mail *')
  let body = String((mail.doc as Comp).body)
  ok(body.includes('16.7% under 16 ms and 50.0% under 100 ms'))
  ok(body.includes('| home → open-gallery | 5 | 230 ms | 100 ms |'))
})

test('unrecognized coordinates cannot put someone’s contents in the tracker', async () => {
  equal(await send([point('my-password', 700)]), [])
  equal(
    await send([{ ...point('submit', 700), page: 'private-app-name' }]),
    [],
  )
})

test('a reload is counted by its cause and files no bug, however long the page stood blank', async () => {
  for (
    let target of [
      'reload',
      'reload-draft',
      'reload-release',
      'reload-platform',
      'reload-away',
      'reload-deploy',
    ]
  ) {
    let [rows] = await send([point(target, 900)])
    equal(rows.map((r) => [!!r.timing, !!r.error]), [[true, false]])
  }
  equal(await send([point('reload-whatever', 900)]), [])
})

test('a reload nobody chose is filed to the tracker with its cause', async () => {
  for (let cause of ['discarded', 'unknown']) {
    let [rows] = await send([point(`reload-${cause}`, 40)])
    let [error] = rows.flatMap((r) => r.error ? [r.error as Comp] : [])
    equal(
      error.message,
      `Unexpected reload: home reloaded under the person (${cause}), blank 40 ms`,
    )
  }
})

test('a sample past its budget is a warning however far past, and a reload nobody chose an error', async () => {
  let levels = async (points: unknown[]) =>
    (await send(points))[0].flatMap((r) =>
      r.error ? [(r.error as Comp).level] : []
    )
  equal(await levels([point('open-admin', 107), point('open-admin', 2001)]), [
    'warning',
    'warning',
  ])
  equal(await levels([point('reload-discarded', 40)]), ['error'])
})

test('a save behind what the page shows is counted, and filed only past its budget', async () => {
  let saved = (ms: number) => ({ ...point('saved', ms), page: 'app' })
  let [rows] = await send([saved(1200)])
  equal(rows.map((r) => [!!r.timing, !!r.error]), [[true, false]])
  let [late] = await send([saved(3400)])
  let [error] = late.flatMap((r) => r.error ? [r.error as Comp] : [])
  equal(
    error.message,
    'Slow interaction: app → saved took 3400 ms (budget 3000 ms)',
  )
})

test('a press to another page whose budget the visitor’s network spent alone is counted, and filed only when the server’s own time spent it', async () => {
  let crossing = (gateway: number) => ({
    page: 'home',
    target: 'open-login',
    ms: 1166,
    ...phases(1166, 0, 623, 524),
    gateway,
  })
  let filed = async (gateway: number) =>
    (await send([crossing(gateway)]))[0].map((r) => [!!r.timing, !!r.error])
  equal(await filed(54), [[true, false]])
  equal(await filed(400), [[true, false], [false, true]])
})

test('slow sign-in reports keep only fixed form and destination labels without changing the bug key', async () => {
  let signIn = { ...point('submit', 2200), page: 'login' }
  let [rows] = await send([
    { ...signIn, form: '/login/code', destination: 'operator' },
    { ...signIn, form: '/login/code?private=1', destination: 'operator' },
    { ...signIn, form: '/login/link', destination: '/my-space/operator' },
    { ...signIn, destination: 'operator' },
    {
      ...signIn,
      target: 'open-login',
      form: '/login',
      destination: 'operator',
    },
  ])
  let reports = rows.flatMap((row) => row.error ? [row.error as Comp] : [])
  equal(reports.map(({ fault }) => fault), [
    ...Array(4).fill('interaction|login → submit'),
    'interaction|login → open-login',
  ])
  equal(
    reports.map((
      { tags },
    ) => [(tags as Comp).form, (tags as Comp).destination]),
    [
      ['/login/code', 'operator'],
      [undefined, undefined],
      ['/login/link', undefined],
      [undefined, undefined],
      [undefined, undefined],
    ],
  )
})

test('a press whose page moved after it was drawn says which parts moved, and only well-formed ones', async () => {
  let moving = (moves: unknown) => ({
    ...point('anchor', 127),
    page: 'login',
    settled: 1261,
    moved: 1,
    moves,
  })
  let said = async (moves: unknown) =>
    (await send([moving(moves)]))[0].flatMap((r) =>
      r.error ? [((r.error as Comp).tags as Comp).moves] : []
    )
  equal(await said([{ at: 1180, what: 'div.Sky>svg.Sky_Far', by: 3 }]), [
    'div.Sky>svg.Sky_Far 3 px at 1180 ms',
  ])
  equal(await said([{ at: 1180, what: 'a private word', by: 3 }]), [undefined])
})
