// The admin's reads of a space's Operator: its store in the inspector
// (admin.ts `inspecting`) and any person's conversation through operator_read,
// each for nobody else.
import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import { meta } from './speaks.ts'
import { TOOLS } from './tools.ts'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { answer } from './admin.ts'
import { manage } from './manage.ts'
import { directoryOf, META } from './directory.ts'
import { platform } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { historyIn } from '@yaks/operator/operator-host'
import { COOKIE } from '@yaks/platform/cookie'
import { sign } from '@yaks/identity/token'

let operatorService = await hostedOperatorService()

let p = platform('admin-operator', { SESSION_SECRET: 'secret' })
let dir = directoryOf(p.env.STORE)
let [jeff, root, eid] = [0, 0, 0].map(() => crypto.randomUUID())
let as = (person: string) => ({
  'x-yak-person': person,
  'x-yak-role': 'owner',
})
await dir.apply({
  entities: [
    {
      entity: { eid: jeff },
      person: {},
      doc: { title: 'Jeff' },
      email: { address: 'jeff@example.com' },
    },
    { entity: { eid: root }, person: {}, doc: { title: 'Root' } },
    { entity: { eid }, space: { slug: 'clerk', store: 'clerk' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: jeff, space: eid, role: 'owner' },
    },
  ],
}, as(jeff))
await dir.apply({
  entities: [{
    entity: { eid: crypto.randomUUID() },
    member: {
      person: root,
      space: (await dir.space(META.space))!.eid,
      role: 'owner',
    },
  }],
}, { ...as(root), 'x-yak-kernel': '1' })

// The space's Builder object, asked by the admin: what it hears is vouched
// as theirs, with the platform's administrative access.
let service = operatorService(
  p.env,
  { person: root, role: 'owner', space: eid, administrative: true },
  operatorModel(() =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: 'test-model',
      items: [{ kind: 'assistant', text: 'Posted T-12, not `T-9`.' }],
      cost: 0.001,
    })
  ),
)
p.env.BUILDER = service.binding
await receive(
  service.store,
  { space: eid, person: jeff, channel: 'chat' },
  'Post the meeting.',
)
await service.drain()

let cookies = Object.fromEntries(
  await Promise.all([jeff, root].map(async (person) => [
    person,
    `${COOKIE}=${await sign({ person, space: null, exp: 4e9 }, 'secret')}`,
  ])),
)
// The store inspected: browse and the inspector mounted over it (admin.ts
// `inspecting`).
let served: string[] = []
p.env.ASSETS = {
  fetch: (req: Request) => {
    served.push(new URL(req.url).pathname)
    if (served.at(-1) == '/_web/index.html') {
      return Promise.resolve(Response.redirect(new URL('/_web/', req.url), 307))
    }
    return Promise.resolve(
      new Response(
        '<html><head></head><body><script src="/web/app.js"></script></body></html>',
      ),
    )
  },
} as unknown as typeof p.env.ASSETS
let inspect = async (
  path: string,
  person = root,
  init: { method?: string; headers?: Record<string, string> } = {},
) =>
  (await answer(
    new Request(`https://yaks.app/admin/${eid}${path}`, {
      ...init,
      headers: { cookie: cookies[person], ...init.headers },
    }),
    p.env,
    `/admin/${eid}${path.split('?')[0]}`,
    dir,
  ))!
let entries = '/api/query?q=' + encodeURIComponent('.entry')
let audits = async () =>
  (await dir.read('.admin_action.operation=operator_inspect')).length

test("the admin inspects a space's Operator store through the inspector's own views, and each read is recorded", async () => {
  let shown = await (await inspect('/_web')).text()
  assertStringIncludes(shown, `"api":"/admin/${eid}/api"`)
  assertStringIncludes(shown, `/admin/${eid}/_web/web/inspector.js?v=`)
  assertEquals(await (await inspect('/_web/owner')).json(), {})
  await inspect('/_web/web/inspector.js')
  assertEquals(served.at(-1), '/_web/inspector.js')
  let before = await audits()
  let rows = await inspect(entries)
  assertEquals(rows.status, 200)
  assert((await rows.json()).length > 0)
  assertEquals(await audits(), before + 1)
})

test('nobody but the admin inspects the store, nor writes it there, nor opens its socket from another site', async () => {
  let before = await audits()
  for (let path of ['/_web', '/_web/web/inspector.js', entries, '/api/vocab']) {
    assertEquals((await inspect(path, jeff)).status, 404)
  }
  assertEquals((await inspect('/api/apply')).status, 404)
  assertEquals(
    (await inspect('/api/query', root, { method: 'POST' })).status,
    404,
  )
  assertEquals(
    (await inspect('/api/ws', root, {
      headers: { upgrade: 'websocket', origin: 'https://evil.yaks.app' },
    })).status,
    403,
  )
  assertEquals(await audits(), before)
})

// A request no session has taken yet, listed beside the conversation.
let calendar = await receive(
  service.store,
  { space: eid, person: jeff, channel: 'chat' },
  'Add a calendar.',
)
// operator_read, asked by the admin, finds each conversation as the admin
// page does: the person's conversation, and a request no session has taken.
let read = async (task: string, more = {}) => {
  let { missing, ...value } = await historyIn(
    service.store,
    { person: root, space: eid, administrative: true },
    { task, ...more },
  )
  return {
    status: missing ? 404 : 200,
    value: JSON.parse(JSON.stringify(missing ?? value)),
  }
}
let talked = await read(rootOf(eid, jeff))
let waits = await read(calendar)
let nothing = await read(crypto.randomUUID())
let byLine = await read(talked.value.entries.at(-1).entity.eid)
test("operator_read reads any person's conversation for the admin, a request no session has taken included", () => {
  assertEquals(talked.status, 200)
  assertEquals(talked.value.entries.length > 0, true)
  assertEquals(waits.status, 200)
  assertEquals(
    waits.value.waiting.map((r: { doc: { body: string } }) => r.doc.body),
    ['Add a calendar.'],
  )
  assertEquals(nothing.status, 404)
  assertStringIncludes(nothing.value.detail, 'with no task')
})
test('operator_read given any line of a conversation reads that conversation', () => {
  assertEquals(byLine.status, 200)
  assertEquals(byLine.value.entries, talked.value.entries)
})

// A long conversation reads back a page at a time from its newest 64, each
// answer naming the before that reads the page preceding it.
let long = rootOf(eid, jeff)
let said = Array.from({ length: 150 }, () => crypto.randomUUID())
let since = '2040-01-01T00:00:00.000Z'
let eids = (page: { entries: { entity: { eid: string } }[] }) =>
  page.entries.map((b) => b.entity.eid)
let first = eids(talked.value)
await service.store.g.apply(
  said.map((eid, i) => ({
    entity: { eid },
    entry: { session: long, seq: 1000 + i },
    content: { body: String(i) },
    created: { at: i < 147 ? '2039-12-31T23:59:59.000Z' : since },
  })),
  { trusted: true, stamp: false },
)
let pages = []
for (let more = {}; more && pages.length < 9;) {
  let { value } = await read(long, more)
  pages.push(value)
  more = value.earlier && { before: value.earlier.before }
}
test('operator_read reads a long conversation back to its start, the newest 64 first', () => {
  let total = first.length + said.length
  assertEquals(pages.map((p) => [p.entries.length, p.earlier?.count]), [
    [64, total - 64],
    [64, total - 128],
    [total - 128, undefined],
  ])
  let read = pages.flatMap(eids)
  assertEquals(new Set(read).size, total)
  assertEquals(read, [
    ...said.slice(-3).sort().reverse(),
    ...said.slice(0, -3).sort().reverse(),
    ...first,
  ])
})
test('operator_read can follow entries from a timestamp, including every entry tied at that time', async () => {
  let update = await read(long, { since })
  assertEquals(update.status, 200)
  assertEquals(eids(update.value), said.slice(-3).sort().reverse())
  assertEquals(update.value.earlier, undefined)
  let caughtUp = await read(long, { since: '2040-01-01T00:00:00.001Z' })
  assertEquals(eids(caughtUp.value), [])
  assertEquals(caughtUp.value.sessions[0].entity.eid, long)
})

test('an admin tool read records the administrator and the requested conversation', async () => {
  let target = rootOf(eid, jeff), via = crypto.randomUUID()
  let out = await TOOLS.find((t) => t.name == 'operator_read')!.run({
    env: p.env,
    dir,
    person: root,
    who: { person: root, via: 'oauth', instrument: via },
  }, { space: 'clerk', task: target, limit: 1, maxBytes: 2048 })
  let page = out.value as { entries: { entity: { eid: string } }[] }
  assertEquals(eids(page), [said.slice(-3).sort()[2]])
  let rows = await meta(p.env).query(
    line`.admin_action.space=${eid} .admin_action.target=${target} &*`,
  )
  let action = rows.find((row) =>
    (row.admin_action as { operation: string }).operation == 'operator_read'
  )!
  assertEquals((action.admin_action as { person: string }).person, root)
  assertEquals((action.created as { by: string }).by, root)
  assertEquals((action.created as { via: string }).via, via)
})

// The person's own server says where an id it names opens.
await dir.apply({
  entities: [{
    entity: { eid: crypto.randomUUID() },
    mcp_server: {
      owner: root,
      name: 'tasks',
      url: 'https://tasks.example/mcp',
    },
    mentions: { url: 'https://tasks.example/{id}' },
  }],
}, { ...as(root), 'x-yak-kernel': '1' })

test('a space member can refresh their own conversation without an administrative write', async () => {
  await dir.apply({
    entities: [{
      entity: { eid: crypto.randomUUID() },
      member: { person: root, space: eid, role: 'editor' },
    }],
  }, { ...as(root), 'x-yak-kernel': '1' })
  await receive(
    service.store,
    { space: eid, person: root, channel: 'chat' },
    'Open my conversation.',
  )
  await service.drain()
  let own = rootOf(eid, root)
  let refresh = (talk: string) =>
    manage(
      new Request(`https://yaks.app/manage/clerk/operator?talk=${talk}`, {
        headers: { cookie: cookies[root] },
      }),
      p.env,
    )
  let res = await refresh(own)
  assertEquals(res.status, 200)
  assertStringIncludes((await res.json()).html, 'https://tasks.example/T-12')
  assertEquals((await refresh(rootOf(eid, jeff))).status, 404)
  assertEquals(
    (await meta(p.env).query(line`.admin_action.target=${own}&*`)).length,
    0,
  )
})
