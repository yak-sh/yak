import { mint } from '@yaks/graph'
import { REACH, TAB_PERSON } from '@yaks/platform/page-graph'
import { settingsEid, settingsOf } from '@yaks/platform/space-pages'
import { clock, equal, test } from '@yaks/testing'
import { manage } from './manage.ts'
import { ADA, ADA_OWNS, as, platform, seeded } from './serving-probe.ts'

let time = clock(Date.now())
let p = platform({ CLOCK: time })
let calls: string[] = []
let active = 0, peak = 0, limited = false, unavailable = false
let store = p.env.STORE
p.env.STORE = {
  idFromName: store.idFromName,
  get: (id, options) => ({
    fetch: async (req) => {
      if (new URL(req.url).pathname != '/face/clear') {
        return await store.get(id, options).fetch(req)
      }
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
      space: { slug: `other-${i}` },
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

test('a person with many spaces saves recognition settings while cleanup runs serially and retries', async () => {
  await using _platform = p
  await save(others[0], false)
  await save(space.eid, true)
  await time.advance(0)
  await p.settled()
  equal(calls, [])

  await save(space.eid, false)
  equal(calls, [])
  await time.advance(0)
  await p.settled()
  equal(limited, true)
  equal(unavailable, true)
  let expected = ['ada/cookbook.aaa111', ...stores].sort()
  equal([...new Set(calls)].sort(), expected)
  let tried = calls.length
  await time.advance(4999)
  await time.advance(0)
  await p.settled()
  equal(calls.length, tried)
  await time.advance(1)
  await time.advance(0)
  await p.settled()

  equal(peak, 1)
  equal(calls.filter((id) => id == 'face-app-1').length, 2)
  equal(calls.filter((id) => id == 'face-app-2').length, 2)
})
