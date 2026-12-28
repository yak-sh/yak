// A page's doors on a branch of an app store (graph.ts `#onBranch`): what a
// draft's preview reads and writes, the branch's words beside main's, and
// what a dropped branch leaves.
import { equal, ok, test } from '@yaks/testing'
import { installPair, made as pairs } from '../../packages/workerd/testing.ts'
import { ownedBy } from '../../packages/directory/testing.ts'
import { directory, fetch as directoryFetch, storeName } from './directory.ts'
import { within } from '@yaks/workerd/defects'
import { BRANCH, branchCosts } from '@yaks/store/door'
import { storeOf } from './speaks.ts'
import { Store } from './graph.ts'
import { KERNEL } from '@yaks/store/meta'
import { vouched } from '@yaks/platform/caller'
import { declared, platform } from './testing.ts'

let p = platform('branch doors')
let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
let owner = crypto.randomUUID()
let space = await ownedBy(dir, owner, 'paging')
await dir.apply({
  entities: [{
    entity: { eid: '$app' },
    app: {
      slug: 'cards',
      version: 1,
      space: space.eid,
      store: 'paging/cards.123456',
      access: 'public',
    },
    doc: { title: 'Cards' },
  }],
})
let app = (await dir.app(space, 'cards'))!
await declared(p.env, space, app)
let name = storeName(space, app)
let served = { eid: app.eid, access: 'public', policy: app.policy ?? 0 }
let main = storeOf(p.env.STORE, name, served)
let send = async (
  door: typeof main,
  path: string,
  init: RequestInit = {},
) => {
  let r = await door(path, init, KERNEL)
  let text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null }
}
let post = (door: typeof main, path: string, body: unknown) =>
  send(door, path, { method: 'POST', body: JSON.stringify(body) })
let words = (defs: Record<string, Record<string, unknown>>) => ({
  $defs: Object.fromEntries(
    Object.entries(defs).map(([comp, properties]) => [comp, { properties }]),
  ),
})

let card = crypto.randomUUID(), note = crypto.randomUUID()
await post(main, '/vocab', words({ card: { name: { type: 'string' } } }))
await post(main, '/apply', [{ entity: { eid: card }, card: { name: 'live' } }])
let made = await post(main, '/branches', {})
let id = made.body.branch.id as number
let branch = storeOf(p.env.STORE, name, { ...served, branch: id })
let person = vouched({ person: owner, role: 'owner' })

let grown = await post(
  branch,
  '/vocab',
  words({
    card: { name: { type: 'string' }, color: { type: 'string' } },
    note: { text: { type: 'string' } },
  }),
)
let watches = {
  raw: true,
  cards: '.card',
  name: `.entity.eid=${card}&.fields=card.name`,
} as const
let object = p.object(name)
let watchDraft = async () => {
  let undo = installPair()
  try {
    let response = await branch(
      '/ws',
      { headers: { upgrade: 'websocket' } },
      person,
    )
    equal(
      response.status,
      101,
      response.ok || response.status == 101 ? '' : await response.text(),
    )
    let ws = pairs.at(-1)![1]
    for (let [id, subscribe] of Object.entries(watches)) {
      await object.webSocketMessage(ws, JSON.stringify({ id, subscribe }))
    }
    return ws
  } finally {
    undo()
  }
}
let draftPage = await watchDraft()
await p.settled()
let initial = draftPage.taken()
let writes = [
  { entity: { eid: card }, card: { name: 'drafted', color: 'red' } },
  { entity: { eid: note }, note: { text: 'only here' } },
]
let wrote = await branch('/apply', {
  method: 'POST',
  body: JSON.stringify(writes),
}, person).then(async (res) => ({ status: res.status, body: await res.json() }))
await p.settled()
let pushed = draftPage.taken()
draftPage.readyState = 3
await object.webSocketClose(draftPage)
let onBranch = await send(branch, '/query?q=.card')
let notes = await send(branch, '/query?q=.note')
let onMain = await send(main, '/query?q=.card')
let mainNotes = await send(main, '/query?q=.note')
let mainWords = await send(main, '/vocab')
let retyped = await post(
  branch,
  '/vocab',
  words({ card: { name: { type: 'number' } } }),
)
let trusted = { ...KERNEL, ...person }
let kept = await branch('/storage', {
  method: 'POST',
  body: JSON.stringify({ set: { theme: 'dark' } }),
}, trusted).then(() => branch('/storage', {}, trusted)).then((r) => r.json())
let mainKept = await main('/storage', {}, trusted).then((r) => r.json())
// A new incarnation over the same object, as a deploy or an eviction makes.
let again = await new Store(p.states.get(name)!, p.env).fetch(
  new Request('https://store/query?q=.card', {
    headers: { ...KERNEL, 'x-store': name, [BRANCH]: String(id) },
  }),
).then((r) => r.json())
// A page's socket on the branch, closed: the runtime has let go of its tags
// by the time its close arrives, and main's pages still list it.
let socket = (() => {
  let held: unknown = null
  return {
    readyState: 1,
    send: () => {},
    serializeAttachment: (v: unknown) => void (held = structuredClone(v)),
    deserializeAttachment: () => held,
  }
})()
let factory = globalThis as { WebSocketPair?: unknown }
factory.WebSocketPair = function () {
  return { 0: {}, 1: socket }
}
await branch('/ws', { headers: { upgrade: 'websocket' } }, KERNEL)
  .catch(() => {})
delete factory.WebSocketPair
socket.readyState = 3
let reports: unknown[] = []
await within(
  { ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) } },
  { request: 'webSocketClose' },
  async () => {
    await p.object(name).webSocketClose(socket)
    await post(main, '/apply', [{
      entity: { eid: card },
      card: { name: 'on' },
    }])
  },
)
let dropped = await send(main, `/branches/${id}`, { method: 'DELETE' })
let gone = await send(branch, '/query?q=.card')
await post(main, `/branches/${id}/restore`, {})
let restoredNotes = await send(branch, '/query?q=.note')
let restoredKept = await branch('/storage', {}, trusted).then((r) => r.json())

// A release selects new words while an older test still holds its branch.
let release = (release: string, base?: string, branch?: number) =>
  storeOf(p.env.STORE, name, { ...served, release, base, branch })
await send(release('1'), '/vocab')
let earlier = release('1', undefined, id)
let count = async () => {
  let response = await earlier('/query?q=.doc', {}, person)
  equal(response.status, 200)
  await response.body?.cancel()
  return branchCosts(response)
}
let before = await count()
let staged = await post(
  release('2', '1'),
  '/vocab',
  words({
    card: { name: { type: 'string' } },
    box: { title: { type: 'string' } },
  }),
)
await send(release('2'), '/vocab')
let after = await count()
let liveAfterRead = await send(main, '/vocab')
await send(release('1'), `/branches/${id}`, { method: 'DELETE' })
let liveAfterDrop = await send(main, '/vocab')
let next = await post(release('1'), '/branches', {})
let liveAfterCreate = await send(main, '/vocab')

test('an older test branch leaves live declarations in place and counts only its own query', () => {
  equal(staged.status, 200, JSON.stringify(staged.body))
  equal(next.status, 201)
  for (let live of [liveAfterRead, liveAfterDrop, liveAfterCreate]) {
    ok(live.body.$defs.box, JSON.stringify(live.body))
  }
  equal(after, before)
})

test('a branch takes words main never declared, and main keeps its own', () => {
  equal(grown.status, 200, JSON.stringify(grown.body))
  equal(Object.keys(mainWords.body.$defs), ['card'])
})

test('a page on a branch writes and reads there, and main never sees it', () => {
  equal(wrote.status, 200, JSON.stringify(wrote.body))
  equal(onBranch.body.map((r: { card: unknown }) => r.card), [
    { name: 'drafted', color: 'red' },
  ])
  equal(notes.body.map((r: { note: unknown }) => r.note), [
    { text: 'only here' },
  ])
  equal(onMain.body.map((r: { card: unknown }) => r.card), [{ name: 'live' }])
  ok(mainNotes.status >= 400, JSON.stringify(mainNotes.body))
})

test('a page on the draft receives another client’s commit on every watch', () => {
  let names = (frames: typeof initial) =>
    Object.fromEntries(frames.map((frame) => [
      frame.id,
      frame.bundles?.find((b) => b.entity.eid == card)?.card,
    ]))
  equal(names(initial), {
    cards: { name: 'live' },
    name: { name: 'live' },
  }, JSON.stringify(initial))
  equal(names(pushed), {
    raw: { name: 'drafted', color: 'red' },
    cards: { name: 'drafted', color: 'red' },
    name: { name: 'drafted' },
  })
})

test('a later incarnation serves a branch under its own words', () =>
  equal(again.map((r: { card: unknown }) => r.card), [
    { name: 'drafted', color: 'red' },
  ]))

test('a branch refuses the words a deploy would', () =>
  ok(retyped.status >= 400 && retyped.status < 500, String(retyped.status)))

test('a branch keeps its pages’ storage apart from main’s', () => {
  equal(kept, { theme: 'dark' })
  equal(mainKept, {})
})

test('a closed socket on a branch closes and broadcasts without a report', () =>
  equal(reports, []))

test('a dropped branch answers nothing', () => {
  equal(dropped.status, 204)
  ok(gone.status >= 400, String(gone.status))
})

test('restore returns branch words and pages’ storage with its records', () => {
  equal(restoredNotes.status, 200, JSON.stringify(restoredNotes.body))
  equal(restoredNotes.body.map((r: { note: unknown }) => r.note), [{
    text: 'only here',
  }])
  equal(restoredKept, { theme: 'dark' })
})

test('a draft page searches its snapshot and its own edits, not live text', async () => {
  let inherited = crypto.randomUUID(), edited = crypto.randomUUID()
  let dropped = crypto.randomUUID(), archived = crypto.randomUUID()
  let liveOnly = crypto.randomUUID(), draftOnly = crypto.randomUUID()
  let doc = (eid: string, title: string, body?: string) => ({
    entity: { eid },
    doc: { title, ...(body ? { body } : {}) },
  })
  let apply = async (door: typeof main, rows: unknown[]) => {
    let answer = await post(door, '/apply', rows)
    equal(answer.status, 200, JSON.stringify(answer.body))
  }
  await apply(main, [
    doc(inherited, 'Council record', 'Council Mínutes from June'),
    doc(edited, 'Planning minutes'),
    doc(dropped, 'Budget minutes'),
    { ...doc(archived, 'Archived minutes'), archived: {} },
  ])
  let made = await post(main, '/branches', {})
  equal(made.status, 201, JSON.stringify(made.body))
  let draft = storeOf(p.env.STORE, name, {
    ...served,
    branch: made.body.branch.id,
  })
  await apply(main, [
    doc(inherited, 'Council record', 'Published agenda'),
    doc(draftOnly, 'Published minutes', 'Live-only debate'),
    doc(liveOnly, 'Published minutes'),
  ])
  await apply(draft, [
    doc(edited, 'Planning agenda'),
    { entity: { eid: dropped }, doc: null },
    doc(draftOnly, 'Draft record', 'Draft Minutes from July'),
  ])
  let query = (door: typeof main, q: string) =>
    send(door, '/query?' + new URLSearchParams({ q }))
  let eids = (rows: { entity: { eid: string } }[]) =>
    rows.map((r) => r.entity.eid).sort()
  let asked = 'minutes*&!archived&.limit=100'
  let result = await query(draft, asked)
  equal(result.status, 200, JSON.stringify(result.body))
  equal(eids(result.body), [inherited, draftOnly].sort())
  let previewRow = result.body.find((r: { entity: { eid: string } }) =>
    r.entity.eid == draftOnly
  )
  equal(previewRow.doc.body, 'Draft Minutes from July')
  equal(previewRow.rank, undefined)
  let live = await query(main, asked)
  equal(live.status, 200, JSON.stringify(live.body))
  equal(eids(live.body), [edited, dropped, liveOnly, draftOnly].sort())
  ok(live.body.some((row: { rank?: unknown }) => row.rank))
  equal((await query(draft, '"council minutes" .count')).body, { count: 1 })
  let page = 'minutes* !archived .order=doc.title .limit=1'
  equal(eids((await query(draft, page)).body), [inherited])
  equal(eids((await query(draft, `${page} .after=${inherited}`)).body), [
    draftOnly,
  ])

  let declared = await post(
    draft,
    '/vocab',
    words({
      bulletin: { text: { type: 'string', search: true } },
    }),
  )
  equal(declared.status, 200, JSON.stringify(declared.body))
  await apply(draft, [{
    ...doc(draftOnly, 'Draft record', 'Draft agenda from July'),
    bulletin: { text: 'ceremony for the council' },
  }])
  equal(eids((await query(draft, asked)).body), [inherited])
  equal(eids((await query(draft, 'ceremony*')).body), [draftOnly])
  equal(eids((await query(main, 'ceremony*')).body), [])
})
