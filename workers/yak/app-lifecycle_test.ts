import { equal, test } from '@yaks/testing'
import { preparedPlatform as platform } from './testing.ts'
import { ADA, SECRET } from '../../packages/identity/testing.ts'

test('candidate declarations and seed trials leave the serving graph alone until selected', async () => {
  let { env } = platform(SECRET)
  let app = crypto.randomUUID()
  let store = env.STORE.get(env.STORE.idFromName('candidate'))
  let request = (
    path: string,
    release: string,
    body?: unknown,
    base?: string,
  ) =>
    store.fetch(
      new Request('https://store' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'x-yak-app': app,
          'x-yak-access': 'private',
          'x-yak-person': ADA,
          'x-yak-role': 'owner',
          'x-yak-release': release,
          ...(base === undefined ? {} : { 'x-yak-base-release': base }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    )
  let words = { $defs: { note: { properties: { text: { type: 'string' } } } } }
  equal(await (await request('/vocab', '0')).json(), {})
  equal((await request('/vocab', '1', words, '0')).status, 200)
  equal(
    (await request('/seed', '1', [{
      entity: { eid: '$note' },
      note: { text: 'accepted' },
    }], '0')).status,
    200,
  )
  equal(await (await request('/vocab', '0')).json(), {})
  equal(await (await request('/query?q=.doc', '0')).json(), [])
  let rows = await (await request('/query?q=.note', '1')).json()
  equal(rows.map((row: { note: { text: string } }) => row.note.text), [
    'accepted',
  ])
  let serving = await (await request('/vocab', '1')).json()
  let next = {
    $defs: {
      ...words.$defs,
      other: { properties: { title: { type: 'string' } } },
    },
  }
  equal((await request('/vocab', '2', next, '1')).status, 200)
  equal(
    (await request('/seed', '2', [{
      entity: { eid: crypto.randomUUID() },
      note: { text: 'refused' },
      created: { at: '2000-01-01T00:00:00Z' },
    }], '1')).ok,
    false,
  )
  let good = (text: string) => ({
    entity: { eid: crypto.randomUUID() },
    note: { text },
  })
  let refused = await request('/seed', '2', [
    good('a'),
    good('b'),
    good('c'),
    { entity: { eid: crypto.randomUUID() }, note: { missing: 'd' } },
    good('e'),
  ], '1')
  equal([refused.status, (await refused.json()).index], [400, 3])
  equal(await (await request('/vocab', '1')).json(), serving)
  rows = await (await request('/query?q=.note', '1')).json()
  equal(rows.map((row: { note: { text: string } }) => row.note.text), [
    'accepted',
  ])

  let deleted = rows[0].entity.eid
  equal(
    (await request('/apply', '1', [{
      entity: { eid: deleted },
      $delete: true,
    }])).status,
    200,
  )
  equal((await request('/vocab', '3', next, '1')).status, 200)
  equal(
    (await request(`/seed?from=${crypto.randomUUID()}`, '3', [{
      entity: { eid: deleted },
      note: { text: 'must stay deleted' },
    }], '1')).status,
    200,
  )
  equal(await (await request('/query?q=.note', '3')).json(), [])
})

test('dormancy keeps rows, revival serves them, and erasure plants an empty graph', async () => {
  let { env, settled } = platform(SECRET)
  let store = env.STORE.get(env.STORE.idFromName('dormant'))
  let request = (path: string, method = 'GET', body?: unknown) =>
    store.fetch(
      new Request(`https://store${path}`, {
        method,
        headers: { 'x-yak-kernel': '1', 'x-store': 'dormant' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    )
  equal(
    (await request('/apply', 'POST', [{
      entity: { eid: '$kept' },
      doc: { title: 'kept' },
    }])).status,
    200,
  )
  equal((await request('/dormant', 'POST')).status, 200)
  equal((await request('/query?q=.doc')).status, 404)
  equal((await request('/revive', 'POST')).status, 200)
  equal((await (await request('/query?q=.doc')).json())[0].doc.title, 'kept')
  equal((await request('/', 'DELETE')).ok, true)
  await settled()
  equal(await (await request('/query?q=.doc')).json(), [])
  equal(
    (await request('/apply', 'POST', [{
      entity: { eid: '$fresh' },
      doc: { title: 'fresh' },
    }])).status,
    200,
  )
  equal((await (await request('/query?q=.doc')).json())[0].doc.title, 'fresh')
})

test('a store seeded before its seed was kept takes a moved seed', async () => {
  let { env } = platform(SECRET)
  let app = crypto.randomUUID()
  let store = env.STORE.get(env.STORE.idFromName('unmarked'))
  let request = async (
    path: string,
    release: string,
    body?: unknown,
    base?: string,
  ) => {
    let response = await store.fetch(
      new Request('https://store' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'x-yak-app': app,
          'x-yak-access': 'private',
          'x-yak-person': ADA,
          'x-yak-role': 'owner',
          'x-yak-release': release,
          ...(base === undefined ? {} : { 'x-yak-base-release': base }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    )
    equal(response.status, 200)
    return await response.json()
  }
  let [kept, edited] = [crypto.randomUUID(), crypto.randomUUID()]
  let notes = (first: string, second: string) =>
    [[kept, first], [edited, second]].map(([eid, text]) => ({
      entity: { eid },
      note: { text },
    }))
  let words = { $defs: { note: { properties: { text: { type: 'string' } } } } }
  await request('/vocab', '0')
  await request('/vocab', '1', words, '0')
  await request('/apply', '1', notes('Old', 'Mine'))
  await request('/vocab', '2', words, '1')
  await request('/seed?prior', '2', notes('Old', 'Old'), '1')
  await request('/seed', '2', notes('New', 'New'), '1')
  let rows = await request('/query?q=.note', '2')
  equal(
    Object.fromEntries(
      rows.map((r: { entity: { eid: string }; note: { text: string } }) => [
        r.entity.eid,
        r.note.text,
      ]),
    ),
    { [kept]: 'New', [edited]: 'Mine' },
  )
})
