import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { appendEntry, sequencing } from './append.ts'
import { sessionTools } from './children.ts'
import { locked, pages, seed, store } from './testing.ts'
import { transcript } from './react.ts'
import { project } from './project.ts'
import { human } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { type Bundle, type Comp, graph, Refused, status } from '@yaks/graph'

let positions = (rows: Bundle[]) => rows.map((b) => (b.entry as Comp).seq)

test('concurrent append and passive notices receive integer sequence positions', async () => {
  let g = locked(store())
  await g.apply([{ entity: { eid: 's' }, session: {} }])
  await Promise.all(
    Array.from(
      { length: 20 },
      (_, i) =>
        appendEntry(g, 's', 'line ' + i, { eid: 'e' + i, notice: true }),
    ),
  )
  assertEquals(
    positions(await transcript(g, 's')),
    Array.from({ length: 20 }, (_, i) => i + 1),
  )
  await appendEntry(g, 's', 'same', { eid: 'e0', notice: true })
  assertEquals(
    positions(await transcript(g, 's')),
    Array.from({ length: 20 }, (_, i) => i + 1),
  )
  await assertRejects(
    async () => {
      await g.apply([{
        entity: { eid: 'fraction' },
        entry: { session: 's', seq: 20.5 },
      }])
    },
    Error,
    'positive integer',
  )
  await assertRejects(
    async () => {
      await g.apply([{
        entity: { eid: 'duplicate' },
        entry: { session: 's', seq: 2 },
      }])
    },
    Error,
    'occupied',
  )
  await assertRejects(
    async () => {
      await g.apply([{ entity: { eid: 'e0' }, entry: { seq: 3.5 } }])
    },
    Error,
    'positive integer',
  )
})

test('append starts after a nested fork boundary', async () => {
  let s = store()
  seed(
    s,
    { entity: { eid: 'parent' }, session: {} },
    { entity: { eid: 'a' }, entry: { session: 'parent', seq: 1 } },
    { entity: { eid: 'b' }, entry: { session: 'parent', seq: 2 } },
    { entity: { eid: 'c' }, entry: { session: 'parent', seq: 3 } },
    { entity: { eid: 'child' }, session: {}, fork: { from: 'b' } },
    { entity: { eid: 'd' }, entry: { session: 'child', seq: 3 } },
    { entity: { eid: 'grand' }, session: {}, fork: { from: 'd' } },
    { entity: { eid: 'e' }, entry: { session: 'grand', seq: 4 } },
  )
  let g = locked(s)
  assertEquals(
    (await transcript(g, 'grand')).map((b) => b.entity.eid),
    ['a', 'b', 'd', 'e'],
  )
  assertEquals(positions(await transcript(g, 'grand')), [1, 2, 3, 4])
  await appendEntry(g, 'grand', 'next')
  assertEquals(positions(await transcript(g, 'grand')), [1, 2, 3, 4, 5])
  await g.apply([{
    entity: { eid: 'new-child' },
    session: {},
    fork: { from: 'd' },
  }, {
    entity: { eid: 'new-input' },
    entry: { session: 'new-child' },
    content: { body: 'new' },
  }])
  assertEquals(positions(await transcript(g, 'new-child')), [1, 2, 3, 4])
})

// These two cases exercise entry allocation, not lock ownership, naming or
// cost accounting: install the sequencing hook at its owning graph boundary.
let appending = () =>
  graph({
    storage: store(),
    vocab: pages,
    plugins: [{
      name: 'entry allocation',
      hooks: { precondition: sequencing },
    }],
  })
let duplicateBatch = appending()
await duplicateBatch.apply([{ entity: { eid: 's' }, session: {} }])
test('batch reservations reject duplicate explicit entries and rollback', async () => {
  let g = duplicateBatch
  await assertRejects(
    async () => {
      await g.apply([
        { entity: { eid: 'a' }, entry: { session: 's', seq: 1 } },
        { entity: { eid: 'b' }, entry: { session: 's', seq: 1 } },
      ])
    },
    Error,
    'occupied',
  )
  assertEquals(await transcript(g, 's'), [])
})

// A child session, its first input, its parent and the parent's entry it
// forks from, written in one batch with the child first.
let childFirst = (): Bundle[] => [
  { entity: { eid: 'child' }, session: {}, fork: { from: 'anchor' } },
  { entity: { eid: 'child-input' }, entry: { session: 'child' } },
  { entity: { eid: 'parent' }, session: {} },
  { entity: { eid: 'anchor' }, entry: { session: 'parent' } },
]
let forking = locked(store()), forked = childFirst()
test('batch child-before-parent order still allocates after the new fork anchor', async () => {
  await forking.apply(forked)
  assertEquals(positions(await transcript(forking, 'child')), [1, 2])
})

let anchored = locked(store())
await anchored.apply(childFirst())
test('an entry allocated in a batch keeps its position', async () => {
  await assertRejects(
    async () => {
      await anchored.apply([{ entity: { eid: 'anchor' }, entry: { seq: 4 } }])
    },
    Error,
    'cannot move',
  )
})

let notices = appending()
await notices.apply([{ entity: { eid: 's' }, session: {} }])
let noticeTool = sessionTools(notices).find((t) => t.name == 'notice')!
test('notice tool admits passive context without callers supplying sequence', async () => {
  let g = notices
  let tool = noticeTool
  let id = await tool.run({ session: 's', body: 'background', eid: 'note' }, {
    session: 's',
    call: { entity: { eid: 'tool-call' } },
    entries: () => Promise.resolve([]),
  })
  assertEquals(id, 'note')
  let rows = await transcript(g, 's')
  assertEquals(positions(rows), [1])
  assertEquals(rows[0].notice, {})
})

test('notice takes a session by its S- number or harness id', async () => {
  let g = graph({
    storage: store(),
    vocab: pages,
    plugins: [
      ids(pages),
      { name: 'entry allocation', hooks: { precondition: sequencing } },
    ],
  })
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'peer' }, session: {} },
    { entity: { eid: 'h' }, session: { id: 'harness-run' } },
  ])
  let [target] = await g.get(['s'], ['entity'])
  let name = human(pages)(target)
  assertEquals(/^S-\d+$/.test(name), true)
  let tool = sessionTools(g).find((t) => t.name == 'notice')!
  let context = {
    session: 'peer',
    call: { entity: { eid: 'tool-call' } },
    entries: () => Promise.resolve([]),
  }
  await tool.run({ session: name, body: 'by number' }, context)
  await tool.run({ session: 'harness-run', body: 'by harness id' }, context)
  let rows = await transcript(g, 's')
  assertEquals(project(rows, rows, new Map()), [
    { kind: 'user', text: 'From session peer:\nby number' },
  ])
  assertEquals((await transcript(g, 'h')).length, 1)
  await assertRejects(
    async () => {
      await tool.run({ session: 'S-999999', body: 'lost' }, context)
    },
    Refused,
    'S-999999 names nothing',
  )
})

for (let sender of ['parent', 'helper', 'peer', 'recipient']) {
  let g = appending()
  await g.apply([
    { entity: { eid: 'parent' }, session: {} },
    {
      entity: { eid: 'recipient' },
      session: {},
      spawned: { parent: 'parent' },
    },
    {
      entity: { eid: 'helper' },
      session: {},
      spawned: { parent: 'recipient' },
    },
    { entity: { eid: 'peer' }, session: {} },
  ])
  let tool = sessionTools(g).find((t) => t.name == 'notice')!
  test(`a passive notice from ${sender} keeps its writer in the assembled prompt`, async () => {
    await tool.run({ session: 'recipient', body: 'I checked the result.' }, {
      session: sender,
      call: { entity: { eid: 'call' } },
      entries: () => Promise.resolve([]),
    })
    await appendEntry(g, 'recipient', 'The platform restarted.', {
      notice: true,
    })
    let rows = await transcript(g, 'recipient')
    assertEquals(project(rows, rows, new Map()), [
      {
        kind: 'user',
        text: `From session ${sender}:\nI checked the result.`,
      },
      { kind: 'user', text: 'From the system:\nThe platform restarted.' },
    ])
  })
}

test("an entry naming no session is refused as its writer's mistake", async () => {
  let g = locked(store())
  let e = await assertRejects(
    async () =>
      await g.apply([{ entity: { eid: 'e' }, entry: { session: 'nobody' } }]),
    Refused,
  )
  assertEquals([status(e), e.message], [
    400,
    "entry.session takes a session's id or name: nobody names no session: " +
    'a session is named by its id (S-12), a #… handle, its eid or its ' +
    'exact title',
  ])
})
