// An app of a paid space with no number of its own texts from yaks.app's
// shared pool (@yaks/phone/pool): each pool number texts one person for one app,
// so two apps texting the same person go from different numbers, and what
// the person texts back reaches the app that texted them from it. Telnyx is
// in memory at its HTTP boundary.
import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import * as apps from './apps.ts'
import { META, stamp, storeName } from './directory.ts'
import { declared } from './testing.ts'
import { endpoints } from './endpoints.ts'
import { arrived } from './operator-texts.ts'
import { FULL } from '@yaks/phone/pool'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'

let POOL = ['+18005550001', '+18005550002']
let HOST = '+12695550142'
let texted: { from: string; to: string; text: string }[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let path = new URL(req.url).pathname
  if (path == '/messaging_profiles') {
    return Response.json({ data: [{ id: 'profile-1' }] })
  }
  if (path.endsWith('/phone_numbers')) {
    return Response.json({
      data: POOL.map((phone_number) => ({ phone_number })),
    })
  }
  let sent = await req.json()
  texted.push({ from: sent.from, to: sent.to, text: sent.text })
  return Response.json({ data: { id: `msg-${texted.length}` } })
})

await using p = platform({ PHONE_SENDER: { via: 'telnyx' } })
let { env } = p
Object.assign(env, { TELNYX_API: telnyx.url, TELNYX_API_KEY: 'a-key' })
let { dir, space } = await seeded(env, 'private')
// The pool is numbers yaks.app's own space holds, marked `pool`.
let yak = (await dir.space(META.space))!
await stamp(env, {
  entities: [
    { entity: { eid: space.eid }, plan: { tier: 'plus' } },
    ...POOL.map((number) => ({
      entity: { eid: crypto.randomUUID() },
      phone_line: { number, via: 'telnyx', space: yak.eid, pool: true },
    })),
  ],
})
for (let slug of ['album', 'party']) {
  await dir.apply({
    entities: [{
      entity: { eid: '$app' },
      doc: { title: slug },
      app: {
        slug,
        space: space.eid,
        version: 1,
        access: 'private',
        store: `ada/${slug}.bbb222`,
      },
    }],
  }, ADA_OWNS)
  await declared(env, space, (await dir.app(space, slug))!)
}

let owner = await as(ADA)
let call = (slug: string, path: string, init: RequestInit = {}) =>
  apps.fetch(
    visit(`/${slug}/api/${path}`, {
      ...init,
      headers: { cookie: owner, 'content-type': 'application/json' },
    }),
    env,
  )
let rows = async (slug: string, q: string) => {
  let app = (await dir.app(space, slug))!
  await p.object(storeName(space, app)).alarm()
  await p.settled()
  let res = await call(slug, `query?q=${encodeURIComponent(q)}`)
  return await res.json() as Record<string, Record<string, unknown>>[]
}
// The app's worker texts the host who agreed: their number, their
// consent, and the text, settled once it is delivered or bounced.
let send = async (slug: string, body: string) => {
  let eid = crypto.randomUUID()
  let wrote = await call(slug, 'apply', {
    method: 'POST',
    body: JSON.stringify({
      entities: [
        { entity: { eid: '$host' }, phone: { number: HOST } },
        {
          entity: { eid: '$consent' },
          sms_consent: {
            person: '$host',
            consent: 'Text me about my album.',
            at: new Date().toISOString(),
          },
        },
        { entity: { eid }, doc: { body }, text: {}, deliver: { to: '$host' } },
      ],
    }),
  })
  assertEquals(wrote.status, 200, await wrote.text())
  let [row] = await until(async () => {
    let found = await rows(slug, `.entity.eid=${eid}&?delivered&?bounced`)
    return found[0]?.delivered || found[0]?.bounced ? found : null
  }, { label: `${slug}'s text settled` })
  return row
}

await send('cookbook', 'Your recipe box is shared.')
await send('album', 'Your album closes tomorrow.')
await send('cookbook', 'A new recipe was added.')
let full = await send('party', 'The party starts at 6.')

test('apps of a paid space text from the shared pool, one number for each app a person hears from', () => {
  assertEquals(texted.map((t) => [t.from, t.text]), [
    [POOL[0], 'Your recipe box is shared.'],
    [POOL[1], 'Your album closes tomorrow.'],
    [POOL[0], 'A new recipe was added.'],
  ])
})

test('an app the pool has no number left for, for that person, is bounced with the reason', () => {
  assertEquals(full.bounced?.reason, FULL)
})

await arrived(env, {
  via: 'telnyx',
  rcs: false,
  id: crypto.randomUUID(),
  from: HOST,
  to: POOL[1],
  text: 'Thanks! Can it stay open?',
  media: [],
  at: new Date().toISOString(),
})
let heard = (slug: string) =>
  rows(slug, `.text.from=${HOST}&?doc`).then((found) =>
    found.map((t) => t.doc?.body)
  )
let album = await heard('album'), cookbook = await heard('cookbook')

test('a reply to a pool number reaches the app that texted from it, and no other', () => {
  assertEquals(album, ['Thanks! Can it stay open?'])
  assertEquals(cookbook, [])
})
