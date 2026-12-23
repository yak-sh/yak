// Scope tickets cannot cross stores or impersonate platform administration.
import { equal, ok, test } from '@yaks/testing'
import { ram } from '@yaks/ram'
import { capture } from '@yaks/tracker/report'
import { options, platform, store, vocab } from './core.ts'
import { sign } from './auth.ts'
import { door } from './door.ts'
import { monitor, PROBES } from './monitor.ts'
import { delivery } from '@yaks/tracker/remote'
import type { Comp } from '@yaks/graph'

let space = '00000000-0000-4000-8000-000000000001'
let other = '00000000-0000-4000-8000-000000000002'
let secret = 'scratch-tracker-secret'
let fixture = () => store(ram(vocab, options), { sink: () => {} })
let ticket = (scope: string, admin = false, exp = Date.now() / 1000 + 60) =>
  sign({ scope, admin, person: 'scratch-person', exp }, secret)
let request = (path: string, token: string, body?: unknown) =>
  new Request(
    `https://tracker.test${path}`,
    {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}` },
      ...body ? { body: JSON.stringify(body) } : {},
    },
  )

let hashIds = await (async () => {
  let g = fixture()
  let app = 'a'.repeat(40), bug = 'b'.repeat(40), error = 'c'.repeat(40)
  await g.ingest(capture(Error('historical failure'), {
    sink: () => {},
    eid: error,
    during: { app },
  }))
  await g.drain()
  await g.graph.apply([{
    entity: { eid: bug },
    bug: { fault: 'historical bug' },
  }], { trusted: true })
  let route = door(g, platform, secret)
  let auth = await sign({
    scope: platform,
    person: 'box',
    admin: true,
    ingest: true,
    mark: true,
    exp: Date.now() / 1000 + 60,
  }, secret)
  let byApp = await route(request(`/bugs?app=${app}`, auth))
  let byBug = await route(request(`/bugs?bug=${bug}`, auth))
  let byHandle = await (await route(
    request(`/bugs?bug=${bug.slice(0, 8)}`, auth),
  )).json()
  let reopened = await route(
    request('/reopen', auth, { bug: bug.slice(0, 8) }),
  )
  let archived = await route(request('/archive', auth, { bug }))
  let notified = await route(
    request('/app-errors', auth, { app, eids: [error], mark: 'notified' }),
  )
  let readError = await route(
    request(
      `/query?q=${encodeURIComponent(`.entity.eid=${error} .error *`)}`,
      auth,
    ),
  )
  return {
    g,
    app,
    bug,
    error,
    byApp: byApp.status,
    byBug: byBug.status,
    byHandle: byHandle.rows?.[0]?.entity.eid,
    reopened: reopened.status,
    archived: archived.status,
    notified: notified.status,
    rows: await readError.json(),
  }
})()
test('tracker reads and marks preserve content-addressed global identities', async () => {
  equal([
    hashIds.byApp,
    hashIds.byBug,
    hashIds.reopened,
    hashIds.archived,
    hashIds.notified,
  ], [200, 200, 200, 200, 200])
  equal(hashIds.byHandle, hashIds.bug)
  equal(hashIds.rows[0].entity.eid, hashIds.error)
  equal((hashIds.rows[0].during as Comp).app, hashIds.app)
  let rows = await hashIds.g.graph.get([hashIds.bug, hashIds.error])
  equal(rows.every((row) => row.archived || row.notified), true)
})

test('tracker doors fail closed for other spaces, expired tickets and nonadmins', async () => {
  let g = fixture()
  let route = door(g, space, secret)
  equal(
    (await route(request('/query?q=.error', await ticket(other)))).status,
    403,
  )
  equal(
    (await route(request('/query?q=.error', await ticket(space, false, 0))))
      .status,
    403,
  )
  equal(
    (await door(g, platform, secret)(
      request('/query?q=.error', await ticket(platform)),
    )).status,
    403,
  )
  equal(
    (await door(g, platform, secret)(
      request('/query?q=.error', await ticket(platform, true)),
    )).status,
    200,
  )
  equal(
    (await door(g, space, undefined)(
      request('/query?q=.error', await ticket(space)),
    )).status,
    403,
  )
})

test('scoped RPC reads, resolves, reopens, archives and never exposes trusted intake', async () => {
  let g = fixture()
  await g.ingest(
    capture(Error('broken'), { sink: () => {}, during: { space } }),
  )
  await g.drain()
  let route = door(g, space, secret)
  let auth = await ticket(space)
  let bugs = await (await route(request('/bugs', auth))).json()
  equal(bugs.length, 1)
  equal((await route(request('/apply', auth, []))).status, 404)
  equal((await route(request('/ingest', auth, []))).status, 404)
  let marker = await sign({
    scope: space,
    person: 'scratch-person',
    mark: true,
    exp: Date.now() / 1000 + 60,
  }, secret)
  let bug = bugs[0].entity.eid
  let bare = await route(request('/resolve', marker, { bug }))
  equal([bare.status, (await g.unseen()).length], [400, 1])
  ok((await bare.json()).error.includes('resolved.cause'))
  equal(
    (await route(
      request('/resolve', marker, { bug, cause: 'a race', recur: 'no' }),
    )).status,
    200,
  )
  equal(((await g.graph.get([bug]))[0].resolved as Comp).cause, 'a race')
  equal((await g.unseen()).length, 0)
  // A reopening takes the resolution back: the bug is open again.
  equal((await route(request('/reopen', marker, { bug }))).status, 200)
  equal((await g.graph.read('.bug.status=open')).length, 1)
  equal(
    (await route(request('/archive', marker, { bug: bugs[0].entity.eid })))
      .status,
    200,
  )
  equal(
    (await route(
      request('/take', marker, { bug: bugs[0].entity.eid, task: 'T-7' }),
    )).status,
    200,
  )
  let [taken] = await g.graph.get([bugs[0].entity.eid], ['taken'])
  equal((taken.taken as { task?: string }).task, 'T-7')
  let box = fixture(), tenant = fixture()
  let receive = door(box, platform, secret)
  let captureRows = capture(Error('box failed'), {
    sink: () => {},
    tags: { handler: 'mail_post', source: 'box' },
  })
  let read = await ticket(platform, true)
  equal((await receive(request('/errors', read, captureRows))).status, 403)
  let intake = await sign({
    scope: platform,
    person: 'box',
    admin: true,
    ingest: true,
    exp: Date.now() / 1000 + 60,
  }, secret)
  let send = delivery(
    { url: 'https://tracker.test', secret },
    ((url, init) => receive(new Request(url, init))) as typeof fetch,
  )
  await send(captureRows)
  await send(captureRows)
  await box.drain()
  equal((await box.bugs()).length, 1)
  equal((await box.graph.read('.error *')).length, 1)
  for (
    let body of [
      [{ ...captureRows[0], bug: { hits: 999 } }],
      [{ ...captureRows[0], $delete: true }],
      [{ ...captureRows[0], during: { space } }],
      [{ ...captureRows[0], trace: {} }],
    ]
  ) equal((await receive(request('/errors', intake, body))).status, 400)
  let member = await sign({
    scope: space,
    person: 'box',
    admin: true,
    ingest: true,
    exp: Date.now() / 1000 + 60,
  }, secret)
  equal(
    (await door(tenant, space, secret)(request('/errors', member, captureRows)))
      .status,
    403,
  )
  equal((await tenant.graph.read('.error *')).length, 0)
  let app = '00000000-0000-4000-8000-000000000003'
  let occurrence = capture(Error('app failed'), {
    sink: () => {},
    during: { space, app },
  })
  await tenant.ingest(occurrence)
  let marks = door(tenant, space, secret)
  let mark = { app, eids: [occurrence[0].entity.eid], mark: 'notified' }
  equal((await marks(request('/app-errors', auth, mark))).status, 403)
  equal(
    await (await marks(request('/app-errors', member, {
      ...mark,
      app: other,
    }))).json(),
    { marked: 0 },
  )
  equal(await (await marks(request('/app-errors', member, mark))).json(), {
    marked: 1,
  })
  equal((await tenant.graph.get(mark.eids))[0].notified != null, true)
  let archived = { ...mark, mark: 'archived' }
  await marks(request('/app-errors', member, archived))
  equal((await tenant.graph.get(mark.eids))[0].archived != null, true)
  equal(
    (await marks(request('/app-errors', auth, {
      ...archived,
      remove: true,
    }))).status,
    403,
  )
  equal(
    await (await marks(request('/app-errors', member, {
      ...archived,
      remove: true,
    }))).json(),
    { marked: 1 },
  )
  let [reopened] = await tenant.graph.get(mark.eids)
  equal(reopened.archived, undefined)
  equal(reopened.notified != null, true)
  equal(
    (await marks(request('/app-errors', member, {
      ...archived,
      remove: 'true',
    }))).status,
    400,
  )

  for (let body of ['null', '{']) {
    equal(
      (await marks(
        new Request('https://tracker.test/app-errors', {
          method: 'POST',
          headers: { authorization: `Bearer ${member}` },
          body,
        }),
      )).status,
      400,
    )
  }
})

// Answering again is not a cause: the outage's bugs stay open for an agent.
let outage = fixture()
let downAt = Date.now()
await monitor(
  outage,
  downAt - 300_001,
  () => Promise.resolve(new Response(null, { status: 503 })),
  downAt,
)
await outage.drain()
let opened = (await outage.unseen()).length
let healthy = ((url: string) =>
  Promise.resolve(
    new Response(null, { status: PROBES.find((p) => p.url == url)!.status }),
  )) as typeof fetch

test('uptime and heartbeat failures group, and stay open once healthy, without a yak binding', async () => {
  await monitor(outage, downAt, healthy, downAt)
  equal(
    [opened, (await outage.bugs(undefined, '.bug.status=open')).length],
    [5, 5],
  )
})

let marked = fixture()
await marked.graph.apply([{
  entity: { eid: other },
  bug: { fault: 'mark-capability', hits: 1, app: space },
}], { trusted: true })
let markDoor = door(marked, platform, secret)
let reader = await ticket(platform, true)
let intakeOnly = await sign({
  scope: platform,
  person: 'scratch-person',
  admin: true,
  ingest: true,
  exp: Date.now() / 1000 + 60,
}, secret)
let marker = await sign({
  scope: platform,
  person: 'scratch-person',
  admin: true,
  mark: true,
  exp: Date.now() / 1000 + 60,
}, secret)
let elsewhere = await sign({
  scope: space,
  person: 'scratch-person',
  mark: true,
  exp: Date.now() / 1000 + 60,
}, secret)
for (let path of ['/resolve', '/archive', '/take', '/reopen']) {
  for (
    let [kind, token] of [['reader', reader], ['intake', intakeOnly], [
      'other scope',
      elsewhere,
    ]]
  ) {
    test(`tracker ${path} refuses ${kind} tickets without marking bugs`, async () => {
      equal(
        (await markDoor(request(path, token, { bug: other }))).status,
        403,
      )
      let [bug] = await marked.graph.get([other], [
        'resolved',
        'archived',
        'taken',
      ])
      equal([bug.resolved, bug.archived, bug.taken], [
        undefined,
        undefined,
        undefined,
      ])
    })
  }
}
for (let path of ['/resolve', '/archive', '/take', '/reopen']) {
  for (
    let [kind, body] of [
      ['a long task', JSON.stringify({ bug: other, task: 'x'.repeat(101) })],
      ['null', 'null'],
      ['invalid JSON', '{'],
      ['array', '[]'],
      ['numbered id', JSON.stringify({ bug: 'B-1' })],
      ['extra fields', JSON.stringify({ bug: other, resolved: {} })],
    ]
  ) {
    test(`tracker ${path} refuses ${kind} mark bodies`, async () => {
      let response = await markDoor(
        new Request(`https://tracker.test${path}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${marker}` },
          body,
        }),
      )
      equal(response.status, 400)
    })
  }
  test(`tracker ${path} refuses missing bugs instead of creating marks`, async () => {
    equal((await markDoor(request(path, marker, { bug: space }))).status, 404)
    let [row] = await marked.graph.get([space], [
      'resolved',
      'archived',
      'taken',
    ])
    equal([row?.resolved, row?.archived, row?.taken], [
      undefined,
      undefined,
      undefined,
    ])
  })
}
for (
  let [body, said] of [
    [
      { bug: other, fix: 'x'.repeat(65) },
      'fix is 65 characters; it takes at most 64',
    ],
    [
      { bug: other, fix: 'a sentence' },
      "fix takes a commit's full sha, 40 or 64 hex characters; a sentence",
    ],
    [
      { bug: other, since: '5b74f5116e' },
      "since takes a commit's full sha, 40 or 64 hex characters; 5b74f5116e",
    ],
    [{ bug: other, cause: 7 }, 'cause must be a string'],
    [{ bug: other, settle: 'false' }, 'settle must be a boolean'],
    [{ bug: other, settle: null }, 'settle must be a boolean'],
    [{ bug: other, why: 'a' }, 'why is not a field here'],
    [{ bug: 'B-1' }, 'bug global eid or handle required'],
  ] as const
) {
  test(`tracker /resolve names what it refuses: ${said}`, async () => {
    let response = await markDoor(request('/resolve', marker, body))
    equal(response.status, 400)
    ok((await response.json()).error.includes(said))
  })
}
test('a grouping-only resolution leaves linked app reports and stopped work alone', async () => {
  let owned = fixture()
  let app = crypto.randomUUID(), occurrence = crypto.randomUUID()
  await owned.ingest(capture(Error('app still failing'), {
    eid: occurrence,
    sink: () => {},
    during: { app, space },
  }))
  await owned.drain()

  let reruns = 0, settlements = 0
  let g = store(ram(vocab, options), {
    sink: () => {},
    settle: (_scope, eids, reason, said) => {
      settlements++
      return owned.settle(eids, reason, said)
    },
    rerun: () => Promise.resolve(++reruns),
  })
  await g.ingest(capture(Error('platform misgrouped the report'), {
    at: '2026-10-18T15:49:30.000Z',
    sink: () => {},
    tags: { source: 'app', scope: space, occurrence, rerun: space },
  }))
  await g.drain()
  let [group] = await g.bugs()
  let route = door(g, platform, secret)
  let response = await route(request('/resolve', marker, {
    bug: group.entity.eid,
    broke: 'Reports from different apps were grouped together.',
    cause: 'The tracker ignored which app failed.',
    recur: 'New reports are grouped by app.',
    settle: false,
  }))
  equal(response.status, 200)
  await g.drain()
  let [resolved] = await g.bugs(undefined, '.bug.status=resolved')
  equal(resolved.entity.eid, group.entity.eid)
  equal((resolved.resolved as Comp).settle, false)
  equal([settlements, reruns], [0, 0])
  equal((await owned.bugs(undefined, '.bug.status=open')).length, 1)
  let [report] = await owned.graph.get([occurrence], ['archived'])
  equal(report.archived, undefined)
})

test('bug marking tickets cannot submit error captures', async () => {
  equal((await markDoor(request('/errors', marker, []))).status, 403)
})

let repairDoor = await (async () => {
  let g = fixture()
  let route = door(g, platform, secret)
  let reader = await ticket(platform, true)
  let writer = await sign({
    scope: platform,
    person: 'repair',
    admin: true,
    mark: true,
    exp: Date.now() / 1000 + 60,
  }, secret)
  return {
    denied: (await route(request('/regroup', reader, {}))).status,
    allowed: await (await route(request('/regroup', writer, {}))).json(),
  }
})()
test('regroup is a narrow admin mark operation, never a reader write', () => {
  equal(repairDoor.denied, 403)
  equal(repairDoor.allowed, { bugs: 0, merged: 0 })
})
for (
  let [kind, token, body, code] of [
    ['reader', reader, { of: 'bug_settle' }, 403],
    ['intake', intakeOnly, { of: 'bug_settle' }, 403],
    ['other scope', elsewhere, { of: 'bug_settle' }, 403],
    ['no of', marker, {}, 400],
    ['a numbered of', marker, { of: 7 }, 400],
  ] as const
) {
  test(`tracker /retry refuses ${kind}`, async () => {
    equal((await markDoor(request('/retry', token, body))).status, code)
  })
}
test('tracker /retry answers how many failed runs it put back', async () => {
  let response = await markDoor(request('/retry', marker, { of: 'mail_post' }))
  equal(await response.json(), { retried: 0 })
})
test('tracker /drop refuses a reader and answers a marker how many it dropped', async () => {
  equal((await markDoor(request('/drop', reader, { of: 'x' }))).status, 403)
  let response = await markDoor(request('/drop', marker, { of: 'error_trim' }))
  equal(await response.json(), { dropped: 0 })
})
for (
  let [kind, token, body, code] of [
    ['reader', reader, { eids: [space], reason: 'r' }, 403],
    ['intake', intakeOnly, { eids: [space], reason: 'r' }, 403],
    ['other scope', elsewhere, { eids: [space], reason: 'r' }, 403],
    ['no reason', marker, { eids: [space] }, 400],
    ['no eids', marker, { eids: [], reason: 'r' }, 400],
  ] as const
) {
  test(`tracker /settle refuses ${kind}`, async () => {
    equal((await markDoor(request('/settle', token, body))).status, code)
  })
}
test('tracker /settle archives the occurrences it names for its reason', async () => {
  let g = fixture()
  let report = '00000000-0000-4000-8000-0000000000a1'
  await g.graph.apply([{
    entity: { eid: report },
    error: { at: '2026-10-18T15:49:30.000Z', bug: other },
    during: { space, app: other },
  }], { trusted: true })
  let response = await door(g, platform, secret)(
    request('/settle', marker, {
      eids: [report],
      reason: 'Fixed by yaks.app: c',
    }),
  )
  equal(await response.json(), { settled: 1 })
  let [row] = await g.graph.get([report], ['archived'])
  equal((row.archived as { reason?: string }).reason, 'Fixed by yaks.app: c')
})
test('tracker /scrub refuses a reader and withholds the credentials stored rows quote', async () => {
  let g = fixture()
  let report = '00000000-0000-4000-8000-0000000000a2'
  await g.graph.apply([{
    entity: { eid: report },
    error: {
      at: '2026-11-27T04:21:35.000Z',
      bug: other,
      tags: { request: 'page /emberwild/~s3cr.et/' },
    },
    during: { space, app: other },
  }], { trusted: true })
  let scrub = (token: string, eids: unknown) =>
    door(g, platform, secret)(request('/scrub', token, { eids }))
  equal((await scrub(reader, [report])).status, 403)
  equal((await scrub(marker, [])).status, 400)
  equal(await (await scrub(marker, [report, space])).json(), { scrubbed: 1 })
  equal(await (await scrub(marker, [report])).json(), { scrubbed: 0 })
  let [row] = await g.graph.get([report], ['error'])
  equal(row.error, {
    at: '2026-11-27T04:21:35.000Z',
    bug: other,
    tags: { request: 'page /emberwild/~token/' },
  })
})

let attempt = await (async () => {
  let tracker = fixture()
  let bug = crypto.randomUUID(), session = crypto.randomUUID()
  await tracker.graph.apply([{
    entity: { eid: bug },
    bug: { fault: 'attempt' },
  }], { trusted: true })
  let marker = await sign({
    scope: platform,
    person: 'box',
    admin: true,
    mark: true,
    exp: Date.now() / 1000 + 60,
  }, secret)
  let route = door(tracker, platform, secret)
  let send = (body: Record<string, unknown>) =>
    route(request('/fix-attempt', marker, { bug, session, ...body }))
  let show = async () =>
    (await route(request(`/bugs?bug=${bug}`, marker))).json()
  return { bug, session, send, show }
})()
test('the signed tracker records one outcome per fixer and shows it on the bug', async () => {
  let { bug, session, send, show } = attempt
  equal((await send({ outcome: 'failed', commits: 'short' })).status, 400)
  equal((await send({ outcome: 'failed', commits: '' })).status, 200)
  let fixed = { outcome: 'resolved', commits: 'a'.repeat(40) }
  equal((await send(fixed)).status, 200)
  equal((await send(fixed)).status, 200)
  let shown = await show()
  equal(shown.attempts.map((row: { fix_attempt: Comp }) => row.fix_attempt), [{
    bug,
    session,
    ...fixed,
  }])
  ok(!shown.rows[0].resolved)
})
