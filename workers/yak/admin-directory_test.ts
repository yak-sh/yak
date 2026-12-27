// The admin's door (admin.ts `answer`): who it is drawn for, and the
// directory's own store in the inspector, which only the admin reads.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { answer } from './admin.ts'
import { directoryOf, META } from './directory.ts'
import { COOKIE } from '@yaks/platform/cookie'
import { sign, verify } from '@yaks/identity/token'
import { lost } from '@yaks/site/status-pages'
import { platform } from './testing.ts'
import { places } from '@yaks/directory/views'

let world = platform('admin directory', { SESSION_SECRET: 'secret' })
let env = world.env
let dir = directoryOf(env.STORE)
await dir.stamp({
  entities: [
    { entity: { eid: 'root' }, person: {} },
    { entity: { eid: 'ann' }, person: {}, email: { address: 'ann@x.com' } },
    { entity: { eid: 'home' }, space: { slug: 'ann', store: 'ann' } },
    {
      entity: { eid: 'notes' },
      app: { slug: 'notes', space: 'home', version: 1, access: 'private' },
      doc: { title: 'Field notes' },
    },
    {
      entity: { eid: 'ann-home' },
      member: { space: 'home', person: 'ann', role: 'owner' },
    },
  ],
})
await dir.apply({
  entities: [{
    entity: { eid: 'root-seat' },
    member: {
      person: 'root',
      space: (await dir.space(META.space))!.eid,
      role: 'owner',
    },
  }],
}, { 'x-yak-person': 'root', 'x-yak-role': 'owner', 'x-yak-kernel': '1' })

let cookies = Object.fromEntries(
  await Promise.all(
    ['ann', 'root'].map(async (person) =>
      [
        person,
        `${COOKIE}=${await sign({ person, space: null, exp: 4e9 }, 'secret')}`,
      ] as const
    ),
  ),
)
let identities = await Promise.all(
  Object.values(cookies).map((cookie) =>
    verify(cookie.slice(cookie.indexOf('=') + 1), 'secret')
  ),
)
assertEquals(identities.map((identity) => identity?.person), ['ann', 'root'])
let asking = (path: string, person?: string) =>
  [
    new Request(`https://yaks.app${path}`, {
      headers: person ? { cookie: cookies[person] } : {},
    }),
    env,
    path.split('?')[0],
    dir,
  ] as const
let outsider = asking('/admin/people')
let login = new Response(null, {
  status: 302,
  headers: { location: '/login?return=%2Fadmin%2Fpeople' },
})

test('a signed-out visitor returns to the directory after signing in', async () => {
  let out = (await answer(...outsider))!
  assertEquals(out.status, login.status)
  assertEquals(out.headers.get('location'), login.headers.get('location'))
})

test('a signed-in person who is not the admin sees no directory', async () => {
  for (
    let path of ['/admin/people', '/admin/_web', '/admin/api/query?q=.person']
  ) {
    assertEquals((await answer(...asking(path, 'ann')))!.status, 404, path)
  }
  assertEquals(lost(env).status, 404)
})

let eid = crypto.randomUUID()
let moved = async (path: string) => {
  let out = (await answer(...asking(path, 'root')))!
  return [out.status, out.headers.get('location')]
}
test("an address of the admin's old lists and pages opens the inspector", async () => {
  for (
    let [from, to] of [
      ['/admin', '/admin/_web/people'],
      ['/admin/spaces', '/admin/_web/spaces'],
      ['/admin/people?tests=1', '/admin/_web/tests'],
      [`/admin/${eid}`, `/admin/_web/${eid}`],
      [`/admin/${eid}/operator`, `/admin/${eid}/_web/sessions`],
      [`/admin/${eid}/operator/c1`, `/admin/${eid}/_web/c1`],
      ['/admin/sessions', '/admin/spending'],
    ]
  ) assertEquals(await moved(from), [302, to])
})

let asked = async (q: string) => {
  let out = (await answer(
    ...asking('/admin/api/query?q=' + encodeURIComponent(q), 'root'),
  ))!
  assertEquals(out.status, 200)
  return await out.json() as { entity: { eid: string } }[]
}
let audits = async () =>
  (await dir.read('.admin_action.operation=directory_inspect')).length

test("each of the inspector's lists reads the directory, and each read is recorded", async () => {
  let before = await audits()
  for (let [i, of] of ['ann', 'home', 'notes'].entries()) {
    let rows = await asked(places[i].page!.query!)
    assert(rows.some((r) => r.entity.eid == of), places[i].href)
  }
  assertEquals(await audits(), before + 3)
})

test('a test account and what is its own are listed apart', async () => {
  await dir.apply({
    entities: [{
      entity: { eid: 'bot' },
      person: {},
      email: { address: 'probe@bot.yak.sh' },
    }],
  }, { 'x-yak-person': 'root', 'x-yak-role': 'owner', 'x-yak-kernel': '1' })
  let held = async (href: string) =>
    (await asked(places.find((p) => p.href == href)!.page!.query!))
      .some((r) => r.entity.eid == 'bot')
  assertEquals([await held('/people'), await held('/tests')], [false, true])
})

let send = async (path: string, init: RequestInit) => {
  let headers = { cookie: cookies.root, ...init.headers }
  return (await answer(
    new Request(`https://yaks.app${path}`, { ...init, headers }),
    env,
    path,
    dir,
  ))!
}
test('the inspector never writes the directory, and its socket opens only from the admin', async () => {
  assertEquals((await send('/admin/api/apply', { method: 'POST' })).status, 404)
  let socket = (origin: string) =>
    send('/admin/api/ws', { headers: { upgrade: 'websocket', origin } })
  assertEquals((await socket('https://evil.yaks.app')).status, 403)
  let plain = await send('/admin/api/ws', {
    headers: { origin: 'https://yaks.app' },
  })
  assertEquals(plain.status, 426)
})
