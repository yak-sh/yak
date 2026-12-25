import { childrenOf, PLATFORM_OBJECT } from './machine.ts'
import { DIRECTORY } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { equal, ok, test, until } from '@yaks/testing'
import { ownedBy } from './directory-fixture.ts'
import { type Bundle, derivedEid } from '@yaks/graph'
import { recordUse, useUntil } from '@yaks/directory/used'
import { directory, fetch as directoryFetch } from './directory.ts'
import { storeOf } from './speaks.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { platform } from './testing.ts'
import { Store } from './graph.ts'
import type { Rule } from './mover.ts'
import { within } from '@yaks/workerd/defects'

let ADMIN = derivedEid('fixture:admin')
let VISITOR = derivedEid('fixture:visitor')

test('an app visit records use in the directory while platform diagnostics do not', async () => {
  await using p = platform('directory use proof')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let space = await ownedBy(dir, VISITOR, 'used-proof')
  await dir.apply({
    entities: [{
      entity: { eid: 'use-proof-app' },
      app: {
        slug: 'probe',
        space: space.eid,
        store: 'used-proof/probe',
        access: 'public',
      },
    }],
  })
  let app = (await dir.app(space, 'probe'))!
  let ask = storeOf(p.env.STORE, 'used-proof/probe', {
    eid: app.eid,
    access: 'public',
  })
  let use = async () =>
    (await meta(p.env).query(line`.entity.eid=${app.eid} ?used`))[0].used
  let installed = await ask('/vocab', {
    method: 'POST',
    body: JSON.stringify({
      $defs: {
        pulse: {
          component: true,
          properties: { n: { type: 'number' } },
        },
      },
    }),
  }, KERNEL)
  await installed.body?.cancel()
  let written = await ask('/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: { eid: 'pulse' }, pulse: { n: 1 } }]),
  }, KERNEL)
  await written.body?.cancel()
  let exposed = await p.object('used-proof/probe').door
  await exposed.graph.apply([{
    entity: { eid: 'owed-platform-retry' },
    effect: {
      handler: 'builder_install',
      target: 'pulse',
      kind: 'started',
      state: 'pending',
      attempts: 1,
      next: '2000-01-01T00:00:00.000Z',
    },
  }], { trusted: true, deferEffects: () => {} })
  let rule: Rule = {
    mark: 'yak/store/use-proof/1',
    live: 'apps',
    find: line`.pulse.n=1`,
    move: (row) => [{ entity: row.entity, pulse: { n: 2 } }],
  }
  let state = p.states.get('used-proof/probe')!
  let current = new Store(state, p.env, [rule])
  let reports: Bundle[] = []
  p.env.ERRORS = {
    send: (rows) => {
      reports.push(...rows)
      return Promise.resolve()
    },
  }
  let get = p.env.STORE.get.bind(p.env.STORE)
  let receiptDown = false
  let stalled = Promise.withResolvers<void>()
  p.env.STORE.get = (id) => {
    if (String(id) == 'used-proof/probe') {
      return { fetch: (r) => current.fetch(r) }
    }
    let stub = get(id)
    return {
      fetch: (r) =>
        receiptDown && String(id) == PLATFORM_OBJECT &&
          new URL(r.url).pathname == '/used'
          ? stalled.promise.then(() =>
            new Response('receipt unavailable', { status: 503 })
          )
          : stub.fetch(r),
    }
  }
  await current.alarm()
  await until(async () => {
    let response = await ask(
      '/query?q=.effect.handler=builder_install',
      {},
      KERNEL,
    )
    return (await response.json() as unknown[]).length == 0
  }, { label: 'owed platform retry completed' })
  let checked = await ask('/query?q=.pulse.n=2', {}, KERNEL)
  let moved = (await checked.json() as unknown[]).length
  let response = await ask('/query?q=.entity', {}, KERNEL)
  await response.body?.cancel()
  // Finish the alarm and any receipts before proving maintenance did not
  // count as use. Otherwise the receipt cache can hide the next request.
  await state.settled()
  equal(await use(), undefined)
  receiptDown = true
  let served: number | undefined
  let mutation = within(
    p.env,
    { request: 'user mutation' },
    () =>
      ask('/apply', {
        method: 'POST',
        body: JSON.stringify([{ entity: { eid: 'pulse' }, pulse: { n: 3 } }]),
      }, {
        'x-yak-person': VISITOR,
        'x-yak-role': 'editor',
      }),
  ).then(async (r) => {
    served = r.status
    await r.body?.cancel()
  })
  let changed: number
  try {
    await until(() => served != null, {
      label: 'mutation served while receipt stalls',
    })
    checked = await ask('/query?q=.pulse.n=3', {}, KERNEL)
    changed = (await checked.json() as unknown[]).length
  } finally {
    stalled.resolve()
  }
  await mutation
  await state.settled()
  equal(
    reports.some((row) =>
      (row as { error?: { tags?: { request?: string } } }).error?.tags
        ?.request == 'record app use'
    ),
    true,
  )
  receiptDown = false
  response = await ask('/query?q=.entity', {}, {
    'x-yak-person': ADMIN,
    'x-yak-role': 'owner',
    'x-yak-administrative': '1',
  })
  await response.body?.cancel()
  await state.settled()
  equal(await use(), undefined)
  response = await ask('/query?q=.entity', {}, {
    'x-yak-person': VISITOR,
    'x-yak-role': 'viewer',
  })
  await response.body?.cancel()
  await state.settled()
  equal(response.status, 200)
  let { at } = ok(await use() as { at: string } | undefined)
  receiptDown = true
  let coalesced = await recordUse(childrenOf(p.env.STORE), app.eid)
  receiptDown = false
  response = await ask('/query?q=.entity', {}, KERNEL)
  await response.body?.cancel()
  equal(await use(), { at })
  equal(moved, 1)
  equal(served, 200)
  equal(changed, 1)
  equal(coalesced, useUntil(Date.parse(at)))
})

let spoken = await (async () => {
  await using p = platform('retired spelling proof')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let space = await ownedBy(dir, VISITOR, 'retired-proof')
  await dir.apply({
    entities: [{
      entity: { eid: 'retired-proof-app' },
      app: {
        slug: 'probe',
        space: space.eid,
        store: 'retired-proof/probe',
        access: 'public',
      },
    }],
  })
  let app = (await dir.app(space, 'probe'))!
  let ask = storeOf(p.env.STORE, 'retired-proof/probe', {
    eid: app.eid,
    access: 'public',
  })
  let status = async (path: string, init: RequestInit = {}) => {
    let r = await ask(path, init, KERNEL)
    await r.body?.cancel()
    return r.status
  }
  let installed = await status('/vocab', {
    method: 'POST',
    body: JSON.stringify({
      $defs: { pulse: { component: true, properties: {} } },
    }),
  })
  let rows = async () =>
    (await meta(p.env).query('.translated'))
      .map((r) => r.translated as { app: string; spelling: string })
      .map(({ app, spelling }) => ({ app, spelling }))
      .sort((a, b) => a.spelling < b.spelling ? -1 : 1)
  let asked = [
    await status('/query?q=.pulse'),
    await status(`/query?q=${encodeURIComponent('.pulse!&.doc?')}`),
    await status(`/query?q=${encodeURIComponent('.pulse!')}`),
  ]
  await until(async () => (await rows()).length == 2, {
    label: 'retired spellings recorded',
  })
  let door = storeOf(p.env.STORE, DIRECTORY)
  let refused = await Promise.all(['.pulse', '.a! .b?'].map(async (s) => {
    let r = await door('/translated', {
      method: 'POST',
      body: JSON.stringify({ eid: app.eid, spelling: s }),
    }, KERNEL)
    await r.body?.cancel()
    return r.status
  }))
  return { app: app.eid, installed, asked, rows: await rows(), refused }
})()

test('a query in a retired spelling records its app and spelling once', () => {
  equal(spoken.installed, 200)
  equal(spoken.asked, [200, 200, 200])
  equal(spoken.rows, [
    { app: spoken.app, spelling: '.doc?' },
    { app: spoken.app, spelling: '.pulse!' },
  ])
  equal(spoken.refused, [400, 400])
})

test('a write to an app stamps when its store changed, and an install does not', async () => {
  await using p = platform('changed-proof')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let space = await ownedBy(dir, VISITOR, 'changed-proof')
  await dir.apply({
    entities: [{
      entity: { eid: 'changed-proof-app' },
      app: {
        slug: 'probe',
        space: space.eid,
        store: 'changed-proof/probe',
        access: 'public',
      },
    }],
  })
  let app = (await dir.app(space, 'probe'))!
  let ask = storeOf(p.env.STORE, 'changed-proof/probe', {
    eid: app.eid,
    access: 'public',
  })
  let row = async () =>
    (await meta(p.env).query(line`.entity.eid=${app.eid} ?changed ?used`))[
      0
    ] as {
      changed?: { at: string }
    }
  let installed = await ask('/vocab', {
    method: 'POST',
    body: JSON.stringify({
      $defs: {
        pulse: { component: true, properties: { n: { type: 'number' } } },
      },
    }),
  }, KERNEL)
  await installed.body?.cancel()
  equal((await row()).changed, undefined)
  let wrote = await ask('/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: { eid: 'pulse' }, pulse: { n: 1 } }]),
  }, KERNEL)
  await wrote.body?.cancel()
  await until(async () => (await row()).changed != null, {
    label: 'write receipt recorded',
  })
  let at = (await row()).changed!.at
  // Before the hour's end, it is the moment of the write, not the hour's end.
  equal(Date.parse(at) <= Date.now(), true)
  // A second report within the hour keeps the first.
  let again = await storeOf(p.env.STORE, DIRECTORY)('/used', {
    method: 'POST',
    body: JSON.stringify({ eid: app.eid, word: 'changed' }),
  }, KERNEL)
  equal(again.status, 200)
  await again.body?.cancel()
  equal((await row()).changed!.at, at)
})
