// The duty, and the contest for it.

import { line } from '@yaks/query'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { Stale } from '@yaks/graph/errors'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { test, tick, until as soon } from '@yaks/testing'
import { blogGraph, pooledBlog } from './testing.ts'
import {
  drop,
  held,
  holding,
  LEASE,
  leaseEid,
  released,
  take,
  until,
} from './lease.ts'

let g = () => {
  let g = blogGraph([], pooledBlog)
  g.apply(
    ['p1', 'p2', 'gone', 'rival'].map((eid) => ({
      entity: { eid },
      subscriber: {},
    })),
  )
  return g
}

// A clock the test moves by hand, so nothing waits.
let at = (ms: number) => () => ms

test('a duty is one row, whoever asks for it', () => {
  assertEquals(leaseEid('@yaks/wake'), leaseEid('@yaks/wake'))
  assert(leaseEid('@yaks/wake') != leaseEid('@yaks/spawn'))
})

test('the first process to ask gets it, and the second is told no', async () => {
  let graph = g()
  assertEquals(await take(graph, 'sweep', { holder: 'p1', now: at(0) }), true)
  assertEquals(await take(graph, 'sweep', { holder: 'p2', now: at(0) }), false)
  let row = await held(graph, 'sweep')
  assertEquals(row?.holder, 'p1')
  assertEquals(row?.name, 'sweep')
})

let deleted = g()
await take(deleted, 'sweep', { holder: 'p1', now: at(0) })
await deleted.apply([{ entity: { eid: leaseEid('sweep') }, $delete: true }])
test('a duty whose row was deleted can be taken again', async () => {
  assertEquals(await take(deleted, 'sweep', { holder: 'p2', now: at(0) }), true)
  assertEquals((await held(deleted, 'sweep'))?.holder, 'p2')
})

// Each duty starts held; these tests exercise renewal and release.
let renewing = g()
await take(renewing, 'sweep', { holder: 'p1', hold: 100, now: at(0) })
let releasing = g()
await take(releasing, 'sweep', { holder: 'p1', hold: 1000, now: at(0) })
let ending = g()
await take(ending, 'ours', { holder: 'p1', hold: 1000, now: at(0) })
await take(ending, 'theirs', { holder: 'p2', hold: 1000, now: at(0) })

let claim = (eid: string, owner = 'p1'): Bundle => ({
  entity: { eid },
  effect: {
    handler: 'post_note',
    target: 'p1',
    state: 'pending',
    attempts: 2,
    next: new Date(2000).toISOString(),
    lease_owner: owner,
    lease_token: eid,
    lease_expiry: new Date(1000).toISOString(),
  },
})
let claimed = g()
await claimed.apply([claim('ours'), claim('theirs', 'p2')], { trusted: true })

test('a holder ending frees only its effect claims and keeps retry history', async () => {
  await claimed.apply(await released(claimed, 'p1'), { trusted: true })
  let [ours, theirs] = await claimed.get(['ours', 'theirs'])
  assertEquals(ours.effect, {
    handler: 'post_note',
    target: 'p1',
    state: 'pending',
    attempts: 2,
    next: new Date(2000).toISOString(),
  })
  assertEquals((theirs.effect as Comp).lease_owner, 'p2')
})

let retired = g()
await retired.apply([
  ...['ours', 'pending', 'other', 'failed'].map((eid): Bundle => ({
    entity: { eid },
    effect: {
      handler: 'post_note',
      target: eid == 'other' ? 'p2' : 'p1',
      kind: 'started',
      state: eid == 'failed' ? 'failed' : 'pending',
      ...eid == 'ours' ? { lease_owner: 'p1', lease_token: 'held' } : {},
    },
    ...eid == 'pending' ? { post: { title: 'Keep me' } } : {},
  })),
  claim('ordinary'),
], { trusted: true })
test('a process ending retires its pending startup, preserving other data and failures', async () => {
  await retired.apply(await released(retired, 'p1'), { trusted: true })
  let rows = await retired.get([
    'ours',
    'pending',
    'other',
    'failed',
    'ordinary',
  ])
  assertEquals(rows.map((b) => [b.entity.eid, !!b.effect]), [
    ['ours', false],
    ['pending', false],
    ['other', true],
    ['failed', true],
    ['ordinary', true],
  ])
  assertEquals(rows[0].tombstone, {})
  assertEquals(rows[1].post, { title: 'Keep me' })
  assertEquals((rows.at(-1)?.effect as Comp)?.lease_owner, undefined)
})

for (let comp of ['lease', 'effect']) {
  let graph = g()
  await take(graph, 'ours', { holder: 'p1', hold: 1000, now: at(0) })
  await graph.apply([claim('run')], { trusted: true })
  let release = await released(graph, 'p1')
  let row = comp == 'lease'
    ? { entity: { eid: leaseEid('ours') }, lease: { holder: 'p2' } }
    : { entity: { eid: 'run' }, effect: { lease_owner: 'p2' } }
  await graph.apply([row], { trusted: true })

  test(`a captured release cannot clear a transferred ${comp} claim`, async () => {
    await assertRejects(
      async () => {
        await graph.apply(release, { trusted: true })
      },
      Stale,
    )
    let [current] = await graph.get([row.entity.eid])
    assertEquals(
      (current[comp] as Comp)[
        comp == 'lease' ? 'holder' : 'lease_owner'
      ],
      'p2',
    )
  })
}

test('a holder ending releases its leases in an ordinary batch without replaying identity stamps', async () => {
  await ending.apply([
    ...await released(ending, 'p1'),
    { entity: { eid: 'p1' }, subscriber: { email: 'ended@example.com' } },
  ])
  assertEquals(await held(ending, 'ours'), { name: 'ours' })
  assertEquals((await held(ending, 'theirs'))?.holder, 'p2')
  assertEquals((await ending.get(['p1']))[0].subscriber, {
    email: 'ended@example.com',
  })
})

test('the holder renews its own, and a rival has to wait out the lapse', async () => {
  let graph = renewing
  // Its own again is a renewal, whatever the clock says.
  assertEquals(
    await take(graph, 'sweep', { holder: 'p1', hold: 100, now: at(50) }),
    true,
  )
  assertEquals(
    (await held(graph, 'sweep'))?.until,
    new Date(150).toISOString(),
  )
  // Still held at 120 because the renewal pushed it out…
  assertEquals(
    await take(graph, 'sweep', { holder: 'p2', hold: 100, now: at(120) }),
    false,
  )
  // …and free once it lapses, with nobody reaping anything.
  assertEquals(
    await take(graph, 'sweep', { holder: 'p2', hold: 100, now: at(200) }),
    true,
  )
})

test('letting go hands it over without waiting, and only the holder may', async () => {
  let graph = releasing
  // Not ours to give up: the row is untouched.
  await drop(graph, 'sweep', { holder: 'p2' })
  assertEquals((await held(graph, 'sweep'))?.holder, 'p1')
  await drop(graph, 'sweep', { holder: 'p1' })
  assertEquals(await held(graph, 'sweep'), { name: 'sweep' })
  // The row stays — what the duty is outlives who was doing it.
  assertEquals((await held(graph, 'sweep'))?.name, 'sweep')
  assertEquals(
    await take(graph, 'sweep', { holder: 'p2', now: at(1) }),
    true,
  )
})

test('a graph with no lease word has nobody to contend with', async () => {
  let graph = blogGraph()
  assertEquals(graph.vocab.comp(LEASE), undefined)
  assertEquals(await take(graph, 'sweep', { holder: 'p1' }), true)
  assertEquals(await take(graph, 'sweep', { holder: 'p2' }), true)
  assertEquals(await held(graph, 'sweep'), undefined)
})

// Doing a duty: the same call for a process that stays and one passing
// through, and the only difference is what its signal already says.

test('a signal already aborted is one pass, and the duty is handed back', async () => {
  let graph = g()
  let passes = 0
  await holding(graph, 'sweep', { holder: 'p1' }, () => void passes++)
  assertEquals(passes, 1)
  assertEquals(await held(graph, 'sweep'), { name: 'sweep' })
})

test('a line passing through leaves a duty somebody is already doing', async () => {
  let graph = g()
  await take(graph, 'sweep', { holder: 'p1', hold: 10_000 })
  let passes = 0
  await holding(graph, 'sweep', { holder: 'p2' }, () => void passes++)
  assertEquals(passes, 0)
  assertEquals((await held(graph, 'sweep'))?.holder, 'p1')
})

test('a process that stays holds the duty until it goes', async () => {
  let graph = g()
  let stop = new AbortController()
  let holder: string | null = null
  let running = holding(
    graph,
    'clock',
    { holder: 'p1', signal: stop.signal },
    (signal) => until(signal),
  )
  await soon(async () => holder = (await held(graph, 'clock'))?.holder ?? null)
  assertEquals(holder, 'p1')
  stop.abort()
  await running
  assertEquals(await held(graph, 'clock'), { name: 'clock' })
})

test('a second process waits, and takes over when the first lapses', async () => {
  let graph = g()
  // A holder that was killed: it never renews and never lets go. The clock is
  // the test's, so the lapse is a move of it and not a wait.
  let clock = 0
  let asked = 0
  let now = () => (asked++, clock)
  await take(graph, 'clock', { holder: 'gone', hold: 30, now })
  let stop = new AbortController()
  let took = false
  let running = holding(
    graph,
    'clock',
    { holder: 'p2', hold: 500, poll: 1, now, signal: stop.signal },
    (signal) => {
      took = true
      return until(signal)
    },
  )
  let before = asked
  await soon(() => asked > before + 1, { label: 'p2 to ask again' })
  assert(!took, 'p2 took a lease that still stood')
  clock = 31
  await soon(() => took, { label: 'p2 to take over' })
  assertEquals((await held(graph, 'clock'))?.holder, 'p2')
  stop.abort()
  await running
})

test('the take is a precondition, so two askers at one instant cannot both win', async () => {
  let graph = g()
  // Both read the same free row, then both write. The second carries a `$was`
  // naming a holder that has moved, and is refused inside the transaction.
  let both = await Promise.all([
    take(graph, 'sweep', { holder: 'p1', now: at(0) }),
    take(graph, 'sweep', { holder: 'p2', now: at(0) }),
  ])
  assertEquals(both.filter(Boolean).length, 1)
  let row = (await graph.read(line`.${LEASE}`))[0][LEASE] as Comp
  assert(row.holder == 'p1' || row.holder == 'p2', String(row.holder))
})

// Another process's take, written the way it lands: the row names it, with an
// expiry this process cannot argue with.
let seize = (graph: Graph, name: string, holder: string, until: number) =>
  graph.apply([{
    entity: { eid: leaseEid(name) },
    [LEASE]: { name, holder, until: new Date(until).toISOString() },
  } as Bundle])

test('a lease lost mid-work stops the work, and the loser waits to take it back', async () => {
  let graph = g()
  let stop = new AbortController()
  let runs: AbortSignal[] = []
  let running = holding(
    graph,
    'clock',
    { holder: 'p1', hold: 15, poll: 1, signal: stop.signal },
    (signal) => {
      runs.push(signal)
      return until(signal)
    },
  )
  await soon(() => runs.length == 1)
  // Another process has it now: p1 lapsed while it was busy, say.
  await seize(graph, 'clock', 'p2', Date.now() + 60_000)
  await soon(() => runs[0].aborted, { label: 'the work to stop' })
  assertEquals(stop.signal.aborted, false)
  // Not p1's to release: p2 keeps it.
  assertEquals((await held(graph, 'clock'))?.holder, 'p2')
  // And when p2's take lapses, p1 is still there to have it back.
  await seize(graph, 'clock', 'p2', 0)
  await soon(() => runs.length == 2, { label: 'the work to run again' })
  assertEquals((await held(graph, 'clock'))?.holder, 'p1')
  stop.abort()
  await running
  assertEquals(await held(graph, 'clock'), { name: 'clock' })
})

test('a take the store fails is asked again, and the duty is not given up', async () => {
  let base = g()
  let fails = 1
  let flaky: Graph = {
    ...base,
    book: (...args) => {
      if (fails-- > 0) throw new Error('database is locked')
      return base.book(...args)
    },
  }
  let told: unknown[] = []
  let stop = new AbortController()
  let took = false
  let running = holding(
    flaky,
    'clock',
    {
      holder: 'p1',
      poll: 1,
      signal: stop.signal,
      report: (e) => void told.push(e),
    },
    (signal) => {
      took = true
      return until(signal)
    },
  )
  await soon(() => took, { label: 'the duty to be taken' })
  assertEquals(told.length, 1)
  stop.abort()
  await running
})

test('a holder known to be gone is passed at once, not waited out', async () => {
  let graph = g()
  await take(graph, 'sweep', { holder: 'p1', hold: 60_000, now: at(0) })
  let asking = (gone: string[]) =>
    take(graph, 'sweep', {
      holder: 'p2',
      now: at(1),
      gone: (holder) => gone.includes(holder),
    })
  // Alive by all anybody can tell: its take stands.
  assertEquals(await asking([]), false)
  assertEquals(await asking(['p1']), true)
  assertEquals((await held(graph, 'sweep'))?.holder, 'p2')
})

test('not waiting, work somebody else holds is theirs, even to a process that stays', async () => {
  let graph = g()
  await take(graph, 'run/t1', { holder: 'p1', hold: 10_000 })
  let passes = 0
  let out = await holding(
    graph,
    'run/t1',
    { holder: 'p2', signal: new AbortController().signal, wait: false },
    () => ++passes,
  )
  assertEquals([out, passes], [undefined, 0])
  assertEquals((await held(graph, 'run/t1'))?.holder, 'p1')
})

test('holding answers what the work answered', async () => {
  assertEquals(await holding(g(), 'sweep', { holder: 'p1' }, () => 7), 7)
})

test('a pass on its way out is renewed while it runs', async () => {
  let graph = g()
  let upto = async () => String((await held(graph, 'sweep'))?.until)
  await holding(graph, 'sweep', { holder: 'p1', hold: 15 }, async () => {
    let first = await upto()
    await soon(async () => await upto() != first, { label: 'a renewal' })
  })
})

test("one holder's leases are renewed together, in one commit", async () => {
  let graph = g()
  let commits: number[] = []
  let counted: Graph = {
    ...graph,
    book: (...args) => {
      commits.push(args[0].length)
      return graph.book(...args)
    },
  }
  let renewed = () => commits.includes(2)
  await Promise.all(
    ['wake', 'mail'].map((name) =>
      holding(
        counted,
        name,
        { holder: 'p1', hold: 15 },
        () => soon(renewed, { label: 'one renewal of both' }),
      )
    ),
  )
})

// Work that ends while a beat's read of its lease is still out. The read then
// answers what it saw or fails, over a store left open or closed behind the
// work. Answers what was told and the lease as it was left.
let leaving = async (o: { answers: boolean; closed: boolean }) => {
  let base = g()
  let out: PromiseWithResolvers<void> | undefined
  let working = false, closed = false
  let graph: Graph = {
    ...base,
    get: async (...args: Parameters<Graph['get']>) => {
      if (closed) throw new Error('the store is closed')
      let rows = await base.get(...args)
      if (working && !out) await (out = Promise.withResolvers<void>()).promise
      return rows
    },
  }
  let told: unknown[] = []
  let stop = new AbortController()
  let running = holding(
    graph,
    'clock',
    {
      holder: 'p1',
      hold: 15,
      signal: stop.signal,
      report: (e) => void told.push(e),
    },
    (signal) => {
      working = true
      return until(signal)
    },
  )
  let read = await soon(() => out, { label: "a beat's read" })
  stop.abort()
  await running
  closed = o.closed
  o.answers ? read.resolve() : read.reject(new Error('the store closed'))
  await tick()
  return { told, lease: await held(base, 'clock') }
}

test('a renewal under way when its work ends does not take the lease back', async () => {
  assertEquals(await leaving({ answers: true, closed: false }), {
    told: [],
    lease: { name: 'clock' },
  })
})

test('a renewal under way when its work ends tells nothing a store closed behind it fails', async () => {
  for (let answers of [true, false]) {
    assertEquals((await leaving({ answers, closed: true })).told, [])
  }
})

test("not waiting, a take the store fails is the caller's to hear", async () => {
  let flaky: Graph = {
    ...g(),
    book: () => {
      throw new Error('database is locked')
    },
  }
  let failed = await holding(
    flaky,
    'run/t1',
    { holder: 'p1', signal: new AbortController().signal, wait: false },
    () => 'ran',
  ).then(() => false, () => true)
  assertEquals(failed, true)
})
