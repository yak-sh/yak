import { type Bundle, mint } from '@yaks/graph'
import { REACH, TAB_PERSON } from '@yaks/dashboard/page-graph'
import { settingsEid, settingsOf } from '@yaks/dashboard/space-pages'
import { clock, equal, test } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { manage } from './manage.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'

// Give the retries a fixed window between the directory's scheduled sweeps.
let time = clock(Date.UTC(2026, 0, 1, 12, 30))
let reports: Bundle[] = []
let tracker = {
  ERRORS: {
    send: (rows: Bundle[]) => (reports.push(...rows), Promise.resolve()),
  },
}
let p = within(tracker, {}, () => platform({ CLOCK: time, ...tracker }), time)
let calls: string[] = []
let active = 0, peak = 0, limited = false, unavailable = false
// Cleanup starts when it likes once a save commits, so it is held here until
// the save has answered: one that waited for it would never answer.
let held = Promise.withResolvers<void>()
let store = p.env.STORE
p.env.STORE = {
  idFromName: store.idFromName,
  get: (id, options) => ({
    fetch: async (req) => {
      if (new URL(req.url).pathname != '/face/clear') {
        return await store.get(id, options).fetch(req)
      }
      await held.promise
      calls.push(String(id))
      peak = Math.max(peak, ++active)
      await Promise.resolve()
      active--
      if (id == 'face-app-0') return new Response(null, { status: 404 })
      if (id == 'face-app-1' && !limited) {
        limited = true
        return new Response(null, {
          status: 429,
          headers: { 'retry-after': '5' },
        })
      }
      if (id == 'face-app-2' && !unavailable) {
        unavailable = true
        return new Response(null, { status: 503 })
      }
      if (id == 'other-app-1') return new Response(null, { status: 503 })
      return new Response(null, { status: 204 })
    },
  }),
}
let { dir, space } = await seeded(p.env, 'private')
let others = Array.from({ length: 20 }, () => mint())
let stores = Array.from({ length: 100 }, (_, i) => `face-app-${i}`)
await dir.apply({
  entities: [
    ...others.flatMap((eid, i) => [{
      entity: { eid },
      space: { slug: `other-${i}`, store: `other-${i}` },
    }, {
      entity: { eid: mint() },
      member: { space: eid, person: ADA, role: 'owner' },
    }]),
    ...[
      ...stores.map((slug) => [slug, space.eid]),
      ...others.map((eid, i) => [`other-app-${i}`, eid]),
    ].map(([slug, space]) => ({
      entity: { eid: mint() },
      app: { slug, space, version: 1, access: 'private', store: slug },
    })),
  ],
}, ADA_OWNS)
let cookie = await as(ADA)
let save = async (space: string, faceRecognition: boolean) => {
  let res = await manage(
    new Request(`https://yaks.app${REACH}/apply`, {
      method: 'POST',
      headers: {
        cookie,
        [TAB_PERSON]: ADA,
        'content-type': 'application/json',
      },
      body: JSON.stringify([{
        entity: { eid: settingsEid(space) },
        spaceSettings: { space, faceRecognition },
      }]),
    }),
    p.env,
  )
  equal(res.status, 200, await res.clone().text())
  equal(settingsOf(await res.json())?.faceRecognition, faceRecognition)
}

let advance = async (ms: number) => {
  await time.advance(ms)
  await time.advance(0)
  await p.settled()
}

let failures = () =>
  reports.filter((row) =>
    (row.error as { tags?: Record<string, string> } | undefined)?.tags
      ?.request == 'effect clear_face_templates'
  )

test('a person with many spaces saves recognition settings while cleanup runs serially and retries', async () => {
  await using _platform = p
  await save(others[0], false)
  await save(space.eid, true)
  await advance(0)
  equal(calls, [])

  await save(space.eid, false)
  equal(calls, [])
  held.resolve()
  await advance(0)
  equal(limited, true)
  equal(unavailable, true)
  let expected = ['ada/cookbook.aaa111', ...stores].sort()
  equal([...new Set(calls)].sort(), expected)
  let tried = calls.length
  await advance(4999)
  equal(calls.length, tried)
  await advance(1)

  equal(peak, 1)
  equal(calls.filter((id) => id == 'face-app-1').length, 2)
  equal(calls.filter((id) => id == 'face-app-2').length, 2)
  equal(failures(), [])

  await save(others[1], true)
  await save(others[1], false)
  await advance(0)
  equal(failures(), [])
  await advance(1000)
  equal(failures(), [])
  await advance(2000)
  equal(calls.filter((id) => id == 'other-app-1').length, 3)
  equal(failures().map((row) => (row.exception as { value: string }).value), [
    'Clearing face templates in other-1/other-app-1 failed. Store returned 503',
  ])
})
