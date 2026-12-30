import {
  inspectedOf,
  type Inspecting,
  operatorInspect,
} from '@yaks/operator/operator-inspect'
import { calledIn } from '@yaks/operator/operator-called'
import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { draftEid } from '@yaks/draft'
import { attachmentRows } from '@yaks/blob/attachment'
import type { Held } from './build-door.ts'
import type { Operator } from './operator-lent.ts'
import { asking, talking } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { storeDoor } from '@yaks/operator/operator-api'
import { managePath } from '@yaks/platform/routes'
import { attachmentAt } from '@yaks/operator/operator-attachments'
import {
  conversationRead,
  historyIn,
  inspectIn,
  operatorFrames,
  operatorRequest,
} from '@yaks/operator/operator-host'
import { seenBy } from '@yaks/operator/operator-access'
import { partsSaid } from '@yaks/mail/parts'
import { chatPage, operatorAnswer } from './operator-page.ts'
import { fixesOf, operatorFixes } from '@yaks/dashboard/dashboard'
import { stopped } from '@yaks/operator/operator-stopped'
import { operatorRepairs, underwayOf } from '@yaks/operator/operator-repairs'
import { activeRepairs } from '@yaks/operator/operator-wait'
import { rootOf } from '@yaks/operator/operator-root'
import { platform } from './testing.ts'
import type { Space } from '@yaks/platform/directory-types'

let operatorMemory = await hostedOperatorMemory()

let store = operatorMemory()
let [
  space,
  ada,
  bea,
  root,
  helper,
  task,
  taskSession,
  request,
  pending,
  repair,
  olderRepair,
  unknown,
  made,
] = Array.from({ length: 13 }, () => crypto.randomUUID())
let who = (person: string): Held => ({ person, space, role: 'owner' })
// Deliberately not rootOf(space, ada): the stored owner determines access.
let secret = 'My private appointment'
let sessions = [root, helper, taskSession]
await store.g.apply([
  { entity: { eid: space } },
  ...[ada, bea].map((eid) => ({ entity: { eid }, person: {} })),
  ...sessions.map((eid) => ({
    entity: { eid },
    session: {},
    ...eid == helper ? { spawned: { parent: root } } : {
      operator_session: { person: ada, space },
    },
  })),
  { entity: { eid: task }, task: {}, doc: { title: secret } },
  {
    entity: { eid: crypto.randomUUID() },
    contains: {},
    edge: { from: task, to: taskSession },
  },
  ...[request, pending].map((eid) => ({
    entity: { eid },
    doc: { title: secret, body: secret },
    operator_request: {
      person: ada,
      space,
      channel: 'chat',
      ...eid == request ? { session: root } : {},
    },
  })),
  {
    entity: { eid: repair },
    operator_item: { person: ada },
    operator_arrival: { channel: 'error' },
    doc: { title: secret, body: secret },
  },
  // One kept before repairs were items.
  {
    entity: { eid: olderRepair },
    operator_request: { person: ada, space, channel: 'error' },
    doc: { title: secret, body: secret },
  },
  ...sessions.map((session) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    content: { body: secret },
  })),
  // A file a step brought back, attached beside its call, owned by its
  // session's person.
  { entity: { eid: made }, entry: { session: root }, call: {} },
  ...attachmentRows(made, [{
    name: 'image.png',
    media_type: 'image/png',
    address: 'c0ffee',
  }]),
  // Knowing the derived id does not confer ownership when the record differs.
  {
    entity: { eid: rootOf(space, bea) },
    session: {},
    operator_session: { person: ada, space },
  },
], { trusted: true })
let operator = {
  store,
  named: () => Promise.resolve(null),
} as unknown as Operator
let door = async (
  person: string,
  path: string,
  args: Record<string, unknown>,
) =>
  (await operatorRequest(
    operator,
    who(person),
    '/operator/' + path,
    args,
    () => undefined,
  ))!
let read = async (person: string, args: Record<string, unknown> = {}) => {
  let response = await conversationRead(operator, who(person), args)
  return { status: response.status, body: await response.json() }
}

let history = async (person: string, args: Record<string, unknown> = {}) => {
  let { missing, ...read } = await historyIn(store, who(person), args)
  return {
    status: missing ? 404 : 200,
    body: JSON.parse(JSON.stringify(missing ?? read)),
  }
}

// operator_read's answer for `task`, the id it echoes back set aside: another
// person's work and nothing at all read alike.
let miss = async (person: string, task: string) =>
  JSON.stringify(await history(person, { task })).replaceAll(task, '<id>')

test('operator_read offers readable conversation IDs on a miss', async () => {
  let missed = await history(ada, { task: unknown })
  assertEquals(missed.status, 404)
  assertStringIncludes(missed.body.detail, root)
  // it names the id it looked for, and which calls give an id
  assertEquals(
    missed.body.summary,
    `No operator task or conversation ${unknown} of yours is in this space.`,
  )
  assertStringIncludes(missed.body.detail, 'from tasks or conversations')
  assertStringIncludes(missed.body.detail, "connector's instrument ID")
  assertEquals((await history(ada, { task: root })).status, 200)
  let foreign = await history(bea, { task: root })
  assertEquals(await miss(bea, root), await miss(bea, unknown))
  assertEquals(foreign.body.detail.includes(root), false)
  assertStringIncludes(foreign.body.detail, 'no recent tasks or conversations')
})

for (
  let [name, open] of Object.entries({ root, helper, task, request, pending })
) {
  test(`only the recorded owner opens a ${name} conversation`, async () => {
    let own = await read(ada, { open })
    assertEquals(own.status, 200)
    assertStringIncludes(JSON.stringify(own.body), secret)
    assertEquals((await read(bea, { open })).status, 404)
    let missing = await read(bea, { open: unknown })
    assertEquals(missing.status, 404)
    assertEquals(await read(bea, { open }), missing)
    assertEquals(
      await read(bea, { open, everyone: true }),
      missing,
    )
  })
}

test('a repair request stays with the Operator even when the member owns the session', async () => {
  for (let open of [repair, olderRepair]) {
    assertEquals((await read(ada, { open })).status, 404)
    assertEquals((await chatPage(env, at, who(ada), open)).status, 404)
  }
})

test('a derived conversation id does not override its stored owner or space', async () => {
  assertEquals(
    (await read(bea, { open: rootOf(space, bea) })).status,
    404,
  )
  let response = await conversationRead(operator, {
    ...who(ada),
    space: unknown,
  }, { open: root })
  assertEquals(response!.status, 404)
})

test('a file a step brought back opens only for its session’s owner', async () => {
  let open = (person: string, file: number) =>
    attachmentAt(asking(store, { person, space }), person, made, file)
  assertEquals(await open(ada, 0), {
    name: 'image.png',
    media_type: 'image/png',
    address: 'c0ffee',
  })
  assertEquals(await open(bea, 0), undefined)
  assertEquals(await open(ada, 1), undefined)
})

test('request and transcript doors hide other people’s requests and tasks', async () => {
  let asks = async (person: string) =>
    (await asking(store, { person, space })('.operator_request') as Bundle[])
      .map((b) => b.entity.eid)
  assertEquals((await asks(ada)).includes(request), true)
  assertEquals(await asks(bea), [])
  assertEquals((await history(bea)).body, {
    tasks: [],
    conversations: [],
    wakes: [],
    subscriptions: [],
  })
  assertEquals(await miss(bea, task), await miss(bea, unknown))
  let own = await history(ada, { task })
  assertStringIncludes(JSON.stringify(own.body.entries), secret)
  let never = () => Promise.reject(new Error('no work starts'))
  await assertRejects(
    () =>
      calledIn({ store, work: never, chat: never }, who(bea), at, {
        id: crypto.randomUUID(),
        to: 'operator_chat',
        args: { task, say: 'Go on.' },
      }),
    Error,
    'Nothing of yours in this space has the id',
  )
  let held = { person: bea, space }
  assertEquals(await stopped(store, held, task), undefined)
  assertEquals(await stopped(store, held, unknown), undefined)
  assertEquals(
    (await stopped(store, { person: ada, space }, task))?.entity.eid,
    taskSession,
  )
})

test('the Dashboard shows only the member’s own pending requests, excluding automatic repairs', async () => {
  let fixes = async (person: string, at = space) =>
    fixesOf(
      await asking(store, { person, space })(
        operatorFixes(at),
      ) as Bundle[],
      at,
    ).map((f) => f.request).sort()
  assertEquals(await fixes(ada), [pending, request].sort())
  assertEquals(await fixes(bea), [])
  assertEquals(await fixes(ada, unknown), [])
})

for (
  let [kept, repairing, word] of [
    ['an item', repair, 'operator_arrival'],
    ['an older request', olderRepair, 'operator_request'],
  ]
) {
  test(`only a repair underway in the space counts, even for a different member: ${kept}`, async () => {
    let ids = [request, repairing, unknown]
    // Only the kernel's own read brings `repairs` (build.ts).
    let line = operatorRepairs({ space, ids })
    let underway = async (held: Parameters<typeof asking>[1]) =>
      underwayOf(await asking(store, held)(line) as Bundle[])
    let repairs = (ids: string[]) => activeRepairs(store.g, space, ids)
    let working = () => underway({ person: bea, space, repairs })
    assertEquals(await working(), [])
    let ask = crypto.randomUUID(), session = crypto.randomUUID()
    let write = (rows: Bundle[]) => store.g.apply(rows, { trusted: true })
    await write([
      { entity: { eid: session }, session: {} },
      { entity: { eid: repairing }, [word]: { session } },
      { entity: { eid: ask }, entry: { session }, ask: {} },
    ])
    assertEquals(await working(), [repairing])
    assertEquals(await underway({ person: bea, space }), [])
    assertEquals(await underway({ person: bea, space: unknown, repairs }), [])
    await write([{
      entity: { eid: ask },
      provisional: { resume_on: 'funds' },
    }])
    assertEquals(await working(), [])
    await write([
      { entity: { eid: ask }, provisional: null },
      { entity: { eid: session }, session: { ended: true } },
    ])
    assertEquals(await working(), [])
    await write([{ entity: { eid: session }, session: { ended: null } }])
    assertEquals(await working(), [repairing])
    await write([{
      entity: { eid: crypto.randomUUID() },
      operator_answer: { request: repairing, text: secret },
    }])
    assertEquals(await working(), [])
  })
}

test('only the kernel, for the platform’s admin, inspects every person’s work and spending', async () => {
  let asked = (held: Parameters<typeof asking>[1], read: 'work' | 'spending') =>
    asking(store, held)(operatorInspect({ space, read })) as Promise<Bundle[]>
  // Only the kernel's own read for the admin brings `inspect` (build.ts).
  let inspect = (asked: Inspecting) =>
    inspectIn(operator, { person: bea, space }, asked)
  let { work } = inspectedOf(
    await asked({ person: bea, space, inspect }, 'work'),
  )
  assertEquals(work!.some((w) => w.open == task), true)
  let { spending } = inspectedOf(
    await asked({ person: bea, space, inspect }, 'spending'),
  )
  assertEquals(Array.isArray(spending!.runs), true)
  for (let read of ['work', 'spending'] as const) {
    assertEquals(await asked({ person: ada, space }, read), [])
    assertEquals(
      await asked({ person: bea, space: unknown, inspect }, read),
      [],
    )
  }
})

let draft = (
  person: string,
  open: string,
  text = 'Unsent private words',
): Bundle => ({
  entity: { eid: draftEid(person, 'operator:' + open) },
  draft: { by: person, place: 'operator:' + open, text },
})
test('a message cannot spend a draft in another person’s conversation', async () => {
  assertEquals(
    (await door(bea, 'receive', {
      say: 'hello',
      request: { channel: 'chat' },
      draft: [draft(ada, root)],
    })).status,
    404,
  )
})

test('live transcript and typing frames go only to the conversation’s owner', async () => {
  let frames = operatorFrames(store)
  let own = talking(frames, ada, space), other = talking(frames, bea, space)
  let elsewhere = talking(frames, ada, unknown)
  await Promise.all([own, other, elsewhere].map((page) => page.ready()))
  for (let session of [root, helper, taskSession]) {
    await frames.tell(session)
    await frames.typing(session, secret)
  }
  // each a step, and the helper's step on its own page as well, and each
  // reply as it was written
  assertEquals(own.steps().length, 4)
  assertEquals(own.typed(), secret.repeat(3))
  for (let page of [other, elsewhere]) {
    assertEquals([page.steps(), page.typed()], [[], ''])
  }
  assertEquals(elsewhere.heard, [{ id: 'talk', bundles: [], reset: true }])
})

let { env } = platform('operator-privacy')
let api = storeDoor(store, {})
env.BUILDER = {
  idFromName: (name) => name,
  get: () => ({
    fetch: async (req: Request) => {
      let held = who(req.headers.get('x-yak-person')!)
      let path = new URL(req.url).pathname
      if (path.startsWith('/api/')) {
        return await api.answer(req, {
          person: held.person,
          space,
          conversation: ({ page, space: _, ...asked }) =>
            conversationRead(operator, held, {
              ...asked,
              at: managePath('operator', at.slug),
              ...page || asked.line ? {} : { data: true },
            }),
        })
      }
      return (await operatorRequest(
        operator,
        held,
        path,
        await req.json(),
        () => undefined,
      ))!
    },
  }),
}
let at = {
  eid: space,
  slug: 'private',
  title: 'Private',
  operator: 'Wren',
} as Space
test('the chat page and its polling door conceal foreign and unknown ids alike', async () => {
  let page = (open: string) => chatPage(env, at, who(bea), open)
  let foreign = await page(root), missing = await page(unknown)
  assertEquals(foreign.status, 404)
  assertEquals(missing.status, 404)
  assertEquals((await foreign.text()).includes(secret), false)
  assertEquals(
    (await (await page(rootOf(space, bea))).text()).includes(secret),
    false,
  )
  for (let open of [root, helper, request, unknown]) {
    let response = await operatorAnswer(
      new Request(`https://yaks.app/manage/private/operator?talk=${open}`),
      env,
      at,
      who(bea),
    )
    assertEquals(response!.status, 404)
    assertEquals(await response!.json(), {
      message: 'The requested conversation is missing.',
    })
  }
  assertEquals((await chatPage(env, at, who(ada), root)).status, 200)
})

test("the Operator's own store, read for one person, shows none of another's conversations", async () => {
  let words = async (person: string, query: string) =>
    JSON.stringify(
      await seenBy(store, { person, member: true }).read(whole(query)),
    )
  for (let query of ['.entry&*', '.operator_request&*', '.session&*']) {
    assertEquals((await words(bea, query)).includes(secret), false, query)
  }
  assertEquals(
    (await seenBy(store, { person: bea, member: true }).get([root, helper]))
      .length,
    0,
  )
  assertStringIncludes(await words(ada, '.entry&*'), secret)
  // What nobody owns, such as a task, stays in view.
  assertStringIncludes(await words(bea, `.entity.eid=${task}&*`), secret)
})

test("a part said in a text holds its reader's rows, none of another member's", async () => {
  let said = (person: string, asked: string) =>
    partsSaid(
      store.g,
      'Here:\n```show\n' + asked + '\n```',
      { person },
    )
  for (let asked of [request, '.operator_request']) {
    assertStringIncludes(await said(ada, asked), secret)
    assertEquals((await said(bea, asked)).includes(secret), false, asked)
  }
})
