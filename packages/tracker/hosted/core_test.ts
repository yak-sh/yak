import { derivedEid } from '@yaks/graph/identity'
// Queue delivery reaches independent tenant graphs through the same admission
// and effect handlers used by Durable Objects, without a platform kernel.

import { equal, ok, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { capture, trail } from '../report.ts'
import { tend } from '../effects.ts'
import { group, trim } from '../group.ts'
import { options, platform, store, vocab } from './core.ts'
import { batch, consume } from './queue.ts'
import { settling } from './object.ts'

let space = '00000000-0000-4000-8000-000000000001'
let other = '00000000-0000-4000-8000-000000000002'
let occurrence = '00000000-0000-4000-8000-000000000003'
let records = (scope?: string, id = occurrence) =>
  capture(Error('broken'), {
    eid: id,
    sink: () => {},
    during: scope ? { space: scope } : {},
  })
let fixture = () => store(ram(vocab, options), { sink: () => {} })

let legacy = (id: string, source = 'yak/git') =>
  capture(Error('legacy failure'), {
    eid: id,
    sink: () => {},
    tags: { migration: 'exception/1', store: source },
    during: { entity: id },
    .../^[a-f0-9]{40}$/.test(id) ? { commit: id } : {},
  })
let deliver = async (g: ReturnType<typeof fixture>, bodies: Bundle[][]) => {
  let ack = 0, retry = 0
  await consume(
    bodies.map((body) => ({
      body,
      ack: () => {
        ack++
      },
      retry: () => {
        retry++
      },
    })),
    () => g,
    async () => {},
    async () => {},
  )
  await g.drain()
  return {
    ack,
    retry,
    rows: await g.graph.read('.error *'),
    bugs: await g.bugs(),
  }
}

for (let id of ['a'.repeat(40), 'b'.repeat(64)]) {
  let body = legacy(id)
  let outcome = await deliver(fixture(), [body, body])
  test(`queued content-addressed errors keep their identity and count retries once (${id.length == 40 ? 'commit' : 'blob'})`, () => {
    equal([outcome.ack, outcome.retry], [2, 0])
    equal(outcome.rows.length, 1)
    let [row] = outcome.rows
    equal(row.entity.eid, id)
    equal((row.during as Comp).entity, id)
    equal((row.error as Comp).commit, id.length == 40 ? id : undefined)
    equal((row.error as Comp).tags, {
      migration: 'exception/1',
      store: 'yak/git',
    })
    equal((outcome.bugs[0].bug as Comp).hits, 1)
    equal(body[0].entity.eid, id)
  })
}

let unchanged = legacy(occurrence)
let unchangedOutcome = await deliver(fixture(), [unchanged, unchanged])
test('UUID migration occurrence identities remain unchanged', () => {
  equal([unchangedOutcome.ack, unchangedOutcome.retry], [2, 0])
  equal(unchangedOutcome.rows[0].entity.eid, occurrence)
})

let invalidNamed = records(undefined, 'ordinary-named-id')
let missingStore = legacy('unscoped-named-id')
;(missingStore[0].error as Comp).tags = { migration: 'exception/1' }
let guarded = legacy('c'.repeat(40))
guarded[0].$was = { error: { bug: null } }
let invalidOutcome = await deliver(fixture(), [
  invalidNamed,
  missingStore,
  guarded,
])
test('ordinary and migration word identities and mutable captures are set aside', () => {
  equal([invalidOutcome.ack, invalidOutcome.retry], [3, 0])
  equal(invalidOutcome.rows, [])
})

let child = derivedEid('child:3b21904a-b0fa-479b-8934-4286ae9c0cb1')
let boxed = records()
boxed[0].during = { session: child }
let boxedOutcome = await deliver(fixture(), [boxed, boxed])
test('box captures retain generated child session references across independent stores', () => {
  equal([boxedOutcome.ack, boxedOutcome.retry], [2, 0])
  equal(boxedOutcome.rows.length, 1)
  equal((boxedOutcome.rows[0].during as Comp).session, child)
  equal((boxedOutcome.bugs[0].bug as Comp).hits, 1)
})

let failedStorage = ram(vocab, options)
await graph({ vocab, storage: failedStorage }).apply([
  {
    entity: { eid: 'failed-bug' },
    bug: { fault: 'failed-settle' },
    resolved: { at: '2026-10-02T00:00:00Z', cause: 'a leak' },
  },
  {
    entity: { eid: 'failed-error' },
    error: {
      bug: 'failed-bug',
      at: '2026-10-01T00:00:00Z',
      tags: { scope: 'space', occurrence: 'o' },
    },
  },
  {
    entity: { eid: 'failed-settle' },
    effect: {
      handler: 'bug_settle',
      target: 'failed-bug',
      comp: 'resolved',
      kind: 'created',
      state: 'pending',
      attempts: 1,
    },
  },
], { trusted: true })
let reported: unknown[] = [], fallback: unknown[] = []
let notificationFailure = Error('space tracker unavailable')
await store(failedStorage, {
  sink: (rows) => void fallback.push(rows),
  report: (error) => void reported.push(error),
  settle: () => Promise.reject(notificationFailure),
}).drain()

test('tracker effects report through their host without a second capture', () => {
  equal(reported, [notificationFailure])
  equal(fallback, [])
})

test('queue commits full bundles then acks, duplicates preserve grouping and hits', async () => {
  let g = fixture()
  let rows = records(space)
  rows.push({
    entity: { eid: '00000000-0000-4000-8000-000000000004' },
    request: { method: 'POST', url: '/apply', status: 500 },
  })
  let acked = 0
  let retry = 0
  let message = {
    body: rows,
    ack: () => {
      acked++
    },
    retry: () => {
      retry++
    },
  }
  await consume(
    [message],
    (scope) => {
      equal(scope, space)
      return g
    },
    async () => {},
    async () => {},
  )
  equal(acked, 1)
  equal((await g.graph.get(rows.map((r) => r.entity.eid))).length, 2)
  await g.drain()
  let [bug] = await g.bugs()
  ok(bug)
  equal((bug.bug as Comp)?.hits, 1)
  let retained = await g.bug(bug.entity.eid)
  equal(await g.bug(String((bug.doc as Comp).title)), retained)
  equal(retained.rows.map((row) => row.entity.eid), [
    bug.entity.eid,
    occurrence,
  ])
  equal(retained.occurrences, 1)
  await consume([message, message], () => g, async () => {}, async () => {})
  await g.drain()
  equal(((await g.bugs())[0].bug as Comp)?.hits, 1)
  equal(acked, 3)
  equal(retry, 0)
})

test('queue isolates platform and each space; mixed or slug scopes never commit', async () => {
  let stores = new Map([[space, fixture()], [other, fixture()], [
    platform,
    fixture(),
  ]])
  let acked = 0
  let retry = 0
  let message = (body: unknown) => ({
    body,
    ack: () => {
      acked++
    },
    retry: () => {
      retry++
    },
  })
  await consume(
    [
      message(records(space)),
      message(records(other)),
      message(records()),
      message([...records(space), ...records(other)]),
      message(records('yourname')),
    ],
    (scope) => stores.get(scope)!,
    async () => {},
    async () => {},
  )
  equal(acked, 5)
  equal(retry, 0)
  for (let [scope, g] of stores) {
    let [row] = await g.graph.get([occurrence])
    equal((row.during as Comp)?.space, scope == platform ? undefined : scope)
  }
})

test('failed admission retries without ack and recovers on redelivery', async () => {
  let g = fixture()
  let acked = 0
  let retry = 0
  let error = 0
  let failed = true
  let message = {
    body: records(space),
    ack: () => {
      acked++
    },
    retry: () => {
      retry++
    },
  }
  let destination = {
    ingest: async (rows: Parameters<typeof g.ingest>[0]) => {
      if (failed) throw Error('store unavailable')
      await g.ingest(rows)
    },
  }
  await consume([message], () => destination, () => {
    error++
    return Promise.reject(Error('report unavailable'))
  }, async () => {})
  equal([acked, retry, error], [0, 1, 1])
  failed = false
  await consume([message], () => destination, async () => {}, async () => {})
  equal(acked, 1)
  equal((await g.graph.get([occurrence])).length, 1)
})

test('same batch duplicate eids do not multiply occurrence counts', async () => {
  let g = fixture()
  let rows = records()
  await g.ingest([...rows, ...rows])
  await g.drain()
  equal(((await g.bugs())[0].bug as Comp)?.hits, 1)
  equal(batch(rows).scope, platform)
})

test("the platform's resolution archives the space's report of a break in a person's app", async () => {
  let owned = fixture()
  let platformed = store(ram(vocab, options), {
    sink: () => {},
    settle: (scope, eids, reason, said) => {
      equal(scope, space)
      return owned.settle(eids, reason, said)
    },
  })
  let broke = (eid: string, at: string, scope?: string, tags = {}) =>
    capture(Error('out of memory: SQLITE_NOMEM'), {
      eid,
      at,
      sink: () => {},
      during: scope ? { space: scope, app: other } : {},
      tags,
    })
  let earlier = '00000000-0000-4000-8000-000000000011'
  let later = '00000000-0000-4000-8000-000000000012'
  await deliver(owned, [broke(earlier, '2026-10-18T15:49:30Z', space)])
  let tagged = { source: 'app', scope: space, occurrence: earlier }
  let { bugs: [bug] } = await deliver(platformed, [
    broke(occurrence, '2026-10-18T15:49:31Z', undefined, tagged),
  ])
  await platformed.mark(bug.entity.eid, 'resolved', {
    cause: 'a statement past the step limit',
    recur: 'no',
  })
  await platformed.drain()
  let open = async () =>
    (await owned.graph.read('.error !archived')).map((r) => r.entity.eid)
  equal(await open(), [])
  let [settled] = await owned.graph.get([earlier], ['archived'])
  equal(
    (settled.archived as Comp).reason,
    'Fixed by yaks.app: a statement past the step limit',
  )
  // The space's bug, left with no open occurrence, is resolved as the
  // platform's was.
  let mine = async () => (await owned.bugs())[0]
  let { cause, recur } = (await mine()).resolved as Comp
  equal([cause, recur], ['a statement past the step limit', 'no'])
  // A break after the resolution is the bug back: the owner hears of it.
  await deliver(owned, [broke(later, new Date().toISOString(), space)])
  equal(await open(), [later])
  equal((await mine()).resolved, undefined)
})

test("a platform resolution leaves a space's bug open while it has an open occurrence, or the platform sends no explanation", async () => {
  let owned = fixture()
  let a = '00000000-0000-4000-8000-000000000021'
  let b = '00000000-0000-4000-8000-000000000022'
  let at = new Date().toISOString()
  await deliver(
    owned,
    [a, b].map((eid) =>
      capture(Error('broken'), {
        eid,
        at,
        sink: () => {},
        during: { space, app: other },
      })
    ),
  )
  let said = { cause: 'c', recur: 'no' }
  let resolved = async () => !!(await owned.bugs())[0].resolved
  equal(await owned.settle([a], 'Fixed by yaks.app: c', said), 1)
  equal(await resolved(), false)
  equal(await owned.settle([b], 'Fixed by yaks.app: c'), 1)
  equal(await resolved(), false)
  equal(await owned.settle([a, b], 'Fixed by yaks.app: c', said), 0)
  equal(await resolved(), true)
})

test("a bug resolved in a space's own tracker archives its app's reports from before the resolution", async () => {
  let owned = fixture()
  let earlier = '00000000-0000-4000-8000-000000000041'
  let later = '00000000-0000-4000-8000-000000000042'
  let broke = (eid: string, at: string) =>
    capture(Error('broken'), {
      eid,
      at,
      sink: () => {},
      during: { space, app: other },
    })
  let { bugs: [bug] } = await deliver(owned, [
    broke(earlier, '2026-10-18T15:49:30Z'),
    broke(later, '2999-01-01T00:00:00Z'),
  ])
  await owned.mark(bug.entity.eid, 'resolved', { cause: 'c', recur: 'no' })
  await owned.drain()
  equal(
    (await owned.graph.read('.error !archived')).map((r) => r.entity.eid),
    [later],
  )
  let [row] = await owned.graph.get([earlier], ['archived'])
  equal((row.archived as Comp).reason, 'Fixed by yaks.app: c')
})

test("a space's tracker on the release before settle waits for it, unreported", async () => {
  let owned = fixture(), reports: unknown[] = []
  let behind = () => {
    throw TypeError('The RPC receiver does not implement the method "settle".')
  }
  let platformed = store(ram(vocab, options), {
    sink: () => {},
    report: (error) => void reports.push(error),
    settle: settling({
      getByName: () => ({
        ingestTrace: behind,
        settle: behind,
        changed: behind,
      }),
    }),
  })
  let at = new Date().toISOString()
  await deliver(owned, [capture(Error('broken'), {
    eid: occurrence,
    at,
    sink: () => {},
    during: { space, app: other },
  })])
  let { bugs: [bug] } = await deliver(platformed, [capture(Error('broken'), {
    eid: other,
    at,
    sink: () => {},
    tags: { source: 'app', scope: space, occurrence },
  })])
  await platformed.mark(bug.entity.eid, 'resolved', { cause: 'c', recur: 'no' })
  await platformed.drain()
  equal(reports, [])
  equal((await owned.graph.read('.error !archived')).length, 1)
})

test('a page trail and the occurrence it joins, in one batch either way, are kept together', async () => {
  let items = [{
    at: '2026-12-14T00:00:00Z',
    category: 'press',
    message: 'Connect',
  }]
  let message = (body: unknown) => ({ body, ack() {}, retry() {} })
  for (let trailFirst of [true, false]) {
    let g = fixture(), rows = records()
    let bodies = [trail(occurrence, items), rows]
    await consume(
      (trailFirst ? bodies : bodies.toReversed()).map(message),
      (scope) => {
        equal(scope, platform)
        return g
      },
      async () => {},
      async () => {},
    )
    let [row] = await g.graph.get([occurrence])
    equal([!!row.error, (row.breadcrumbs as Comp)?.items], [true, items])
  }
})

test('an occurrence its bug trims away owes no frames', async () => {
  // Grouped by hand, as nothing drains the pool here: every run waits. Only a
  // store with a frame resolver owes them.
  let { graph: g } = store(ram(vocab, options), {
    sink: () => {},
    enrich: (row) => row,
  })
  let ids = [1, 2, 3, 4].map(() => crypto.randomUUID())
  let bug: string | undefined
  for (let [i, id] of ids.entries()) {
    let at = `2026-10-02T00:00:0${i}Z`
    await g.apply(capture(Error('broken'), { eid: id, at, sink: () => {} }), {
      trusted: true,
    })
    bug = await group(g, id)
  }
  let owed = async () =>
    new Set(
      (await g.read('.effect.handler=error_frames *'))
        .map((b) => (b.effect as Comp).target),
    )
  equal(await owed(), new Set(ids))
  await trim(g, bug!, 2)
  equal(await owed(), new Set(ids.slice(2)))
})

test("a space's tracker says when an app's last open error is archived, and when one is opened again", async () => {
  let said: [string, boolean][] = []
  let owned = store(ram(vocab, options), {
    sink: () => {},
    repairing: (app, open) => Promise.resolve(said.push([app, open])),
  })
  let a = '00000000-0000-4000-8000-000000000031'
  let b = '00000000-0000-4000-8000-000000000032'
  await deliver(
    owned,
    [a, b].map((eid) =>
      capture(Error('broken'), {
        eid,
        sink: () => {},
        during: { space, app: other },
      })
    ),
  )
  let mark = async (eids: string[], remove = false) => {
    await owned.markErrors(other, eids, 'archived', remove)
    await owned.drain()
  }
  await mark([a])
  await mark([b])
  await mark([b], true)
  await owned.settle([b], 'Fixed by yaks.app: c')
  await owned.drain()
  equal(said, [[other, true], [other, false], [other, true], [other, false]])
})

test('an error that lands while its app is being called fixed opens the repair again', async () => {
  let owned = fixture(), said: boolean[] = []
  await tend(owned.graph, other, async (_, open) => {
    said.push(open)
    if (!open) {
      await owned.ingest(capture(Error('broken'), {
        eid: occurrence,
        sink: () => {},
        during: { space, app: other },
      }))
    }
  })
  equal(said, [false, true])
})
