// The admin's door (admin.ts `answer`): who it is drawn for, and what a list's
// search and a row's page find, read from the directory as it keeps them.
import { PAGE } from '@yaks/admin/census'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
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
let html = async (path: string) => {
  let out = (await answer(...asking(path, 'root')))!
  return { status: out.status, text: await out.text() }
}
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

test('the admin directory entrance opens its people list', async () => {
  assertEquals(await html('/admin?q=ann'), await html('/admin/people?q=ann'))
})

test("the admin's people list shows who a search finds, and nobody else", async () => {
  let found = await html('/admin/people?q=ann')
  assertEquals(found.status, 200)
  assertStringIncludes(found.text, 'ann@x.com')
  assertEquals(
    (await html('/admin/people?q=nobody')).text.includes('ann@x.com'),
    false,
  )
})

test('the directory keeps the query and test accounts in the title bar search', async () => {
  let { text } = await html('/admin/people?q=ann&tests=1')
  let { document } = parseHTML(text)
  let form = document.querySelector('.Frame_Bar form[role=search]')!
  assertEquals(form.getAttribute('action'), '/admin/people')
  assertEquals(
    [...form.querySelectorAll('input')].map((
      field,
    ) => [field.name, field.value]),
    [['q', 'ann'], ['tests', '1']],
  )
})

test('a list narrows by conditions and opens newest first', async () => {
  let has = async (q: string) =>
    (await html(`/admin/apps?q=${encodeURIComponent(q)}`)).text
      .includes('ann/notes')
  assertEquals(await has('.app.access=private'), true)
  assertEquals(await has('.app.access=private field'), true)
  assertEquals(await has('.app.access=public'), false)
  assertEquals(await has('.app.access=public|.app.access=private'), true)
  let refused = await html('/admin/apps?q=.nothing.here=1')
  assertEquals(refused.status, 200)
  assertStringIncludes(refused.text, 'data-refine')
  let rows = JSON.parse((await html('/admin/apps?rows=1')).text)
  assertEquals(
    rows.some((r: { app?: { access: string } }) => r.app?.access == 'private'),
    true,
  )
})

test('a person in the admin directory opens to the spaces they own', async () => {
  let { status, text } = await html('/admin/ann')
  assertEquals(status, 200)
  assertStringIncludes(text, 'Owner of')
  assertStringIncludes(text, 'ann.yaks.app')
})

test('the admin app search finds app names through their space', async () => {
  for (let q of ['ann', 'ann/notes', 'field', '"field notes"', 'notes field']) {
    let { status, text } = await html(`/admin/apps?q=${q}`)
    assertEquals(status, 200)
    assertStringIncludes(text, 'Field notes')
    assertStringIncludes(text, 'ann/notes')
  }
})

test('a quoted directory search keeps the words in order', async () => {
  for (let q of ['"notes field"', '""']) {
    let { status, text } = await html(`/admin/apps?q=${q}`)
    assertEquals(status, 200)
    assertEquals(text.includes('ann/notes'), false)
  }
})

test('a list draws a page of its rows, most recently active first, and the next page after the last', async () => {
  let at = (n: number) => new Date(Date.UTC(2026, 9, 1, 0, n)).toISOString()
  let many = Array.from({ length: PAGE + 2 }, (_, i) => ({
    entity: { eid: `paged-${i}` },
    person: {},
    email: { address: `paged-${i}@example.com` },
    used: { at: at(i) },
  }))
  await dir.stamp({ entities: many })
  // Each person the page draws, by number.
  let paged = (text: string) =>
    [...text.matchAll(/paged-(\d+)@example/g)].map((m) => +m[1])
  let first = await html('/admin/people?sort=active&q=paged-')
  assertEquals(
    paged(first.text),
    Array.from({ length: PAGE }, (_, i) => PAGE + 1 - i),
  )
  let next = /href="([^"]*after=[^"]*)"/.exec(first.text)![1]
    .replaceAll('&amp;', '&')
  let rest = await html(next)
  assertEquals(paged(rest.text), [1, 0])
  assertEquals(rest.text.includes('after='), false)
})

let eid = crypto.randomUUID()
let moved = async (path: string) => {
  let out = (await answer(...asking(path, 'root')))!
  return [out.status, out.headers.get('location')]
}
test("a visits or support contract address opens its space's own page", async () => {
  for (
    let [from, to] of [
      [`/admin/visits/${eid}`, `/admin/${eid}`],
      [`/admin/visits/${eid}?bots=1`, `/admin/${eid}?bots=1`],
      [`/admin/support-contracts/${eid}`, `/admin/${eid}#support-contract`],
    ]
  ) assertEquals(await moved(from), [302, to])
})

test("every link down the admin's side opens a page of the admin's own", async () => {
  let { document } = parseHTML((await html('/admin/people')).text)
  let side = [...document.querySelectorAll('a[href^="/admin/"]')]
    .map((a) => a.getAttribute('href')!)
  for (let page of ['people', 'spaces', 'apps', 'sessions', 'spending']) {
    assert(side.includes(`/admin/${page}`), page)
  }
  assertEquals(side.filter((href) => href.includes('_web')), [])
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
