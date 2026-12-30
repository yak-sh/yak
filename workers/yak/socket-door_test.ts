// A page's socket through the app door (apps.ts `/ws`): one round trip to its
// store, which answers the socket whatever words its app borrows (graph.ts
// `#lending`).
import { KIND } from '@yaks/durable-object/kind'
import { clock, equal, test } from '@yaks/testing'
import { assert } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { within } from '@yaks/fp'
import { installPair, made } from '../../packages/workerd/testing.ts'
import * as apps from './apps.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { KERNEL } from '@yaks/store/meta'
import { vouched } from '@yaks/platform/caller'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'
import { storeOf } from './speaks.ts'
import { Store } from './graph.ts'
import { socketDirectory } from '../../packages/directory/testing.ts'
import { state } from './testing.ts'

// Ada opens her cookbook's socket, with `uses` held by its store; what comes
// back, and what the door asked the store on the way.
let opened = async (uses?: Record<string, string>) => {
  await using scenario = platform()
  let { env } = scenario
  let { app } = await seeded(env)
  let store = env.STORE.get(env.STORE.idFromName(app.store!))
  if (uses) {
    let put = await store.fetch(
      new Request('https://store/uses', {
        method: 'POST',
        headers: { 'x-store': app.store!, ...KERNEL },
        body: JSON.stringify(uses),
      }),
    )
    await put.body?.cancel()
  }
  let asked: string[] = []
  let stores = env.STORE
  env.STORE = {
    idFromName: (name) => stores.idFromName(name),
    get: (id) => ({
      fetch: (req: Request) => {
        let { pathname, search } = new URL(req.url)
        if (['/ws', '/uses'].includes(pathname)) asked.push(pathname + search)
        return stores.get(id).fetch(req)
      },
    }),
  }
  let undo = installPair()
  try {
    let res = await apps.fetch(
      visit('/cookbook/api/ws', {
        headers: { cookie: await as(ADA), upgrade: 'websocket' },
      }),
      env,
    )
    await res.body?.cancel()
    return { status: res.status, asked }
  } finally {
    undo()
  }
}

let own = await opened()
let borrowing = await opened({ shelf: 'library' })
test('a page socket opens in one round trip to its store, whatever it borrows', () =>
  equal([own, borrowing], [
    { status: 101, asked: ['/ws'] },
    { status: 101, asked: ['/ws'] },
  ]))

test('a Store answers queries, writes and reconnects while a socket restores', async () => {
  let name = 'ada/cookbook'
  let ctx = state(name)
  using _storage = ctx.storage
  let [app, old, back] = Array.from({ length: 3 }, () => crypto.randomUUID())
  let directory = socketDirectory(app, { [old]: 'owner', [back]: 'owner' })
  let checked = Promise.withResolvers<void>()
  let restore = Promise.withResolvers<void>()
  let hold = false
  let bind = {
    STORE: {
      ...directory,
      get: (id: unknown) => ({
        fetch: async (req: Request) => {
          if (hold && new URL(req.url).searchParams.get('q')?.includes(old)) {
            checked.resolve()
            await restore.promise
          }
          return directory.get(id).fetch(req)
        },
      }),
    },
  }
  let store = new Store(ctx, bind)
  let ask = (path: string, person: string, init: RequestInit = {}) =>
    store.fetch(
      new Request('http://store' + path, {
        ...init,
        headers: {
          ...init.headers,
          'x-store': name,
          'x-yak-app': app,
          'x-yak-access': 'private',
          'x-yak-person': person,
          'x-yak-role': 'owner',
          'x-yak-policy': '1',
        },
      }),
    )
  let upgrade = { headers: { upgrade: 'websocket' } }
  let undo = installPair()
  try {
    equal((await ask('/ws', old, upgrade)).status, 101)
    await ctx.settled()
    hold = true
    store = new Store(ctx, bind)
    let answer = ask('/ws', back, upgrade)
    try {
      await checked.promise
      let title = 'Written during socket restoration'
      let write = ask('/apply', back, {
        method: 'POST',
        body: JSON.stringify([{
          entity: { eid: crypto.randomUUID() },
          doc: { title },
        }]),
      })
      let query = ask('/query?q=.doc', back)
      let time = clock()
      let timely = within(Promise.all([answer, write, query]), 1, time)
      await time.advance(1)
      equal((await timely)?.map((response) => response.status), [101, 200, 200])
      let read = await ask('/query?q=.doc', back)
      let rows = await read.json() as { doc: { title: string } }[]
      equal(rows.some((row) => row.doc.title == title), true)
    } finally {
      restore.resolve()
      await answer
      await ctx.settled()
    }
  } finally {
    undo()
  }
})

// A watch the app's store cannot read is the page's code wrong: the store
// files it as the app's break, once however often the page asks it again, and
// the page still hears the refusal (graph.ts `#mistook`).
let DRAFT = crypto.randomUUID()
let mistaking = async (at: { version: number; draft?: boolean }) => {
  let filed: Bundle[] = []
  await using scenario = platform({
    ERRORS: { send: (rows) => Promise.resolve(void filed.push(...rows)) },
  })
  let { env, object, settled } = scenario
  let { app, dir } = await seeded(env)
  await dir.apply({
    entities: [{ entity: { eid: app.eid }, app: { version: at.version } }],
  }, ADA_OWNS)
  let served = { eid: app.eid, access: 'public', policy: app.policy ?? 0 }
  let undo = installPair()
  try {
    let res: Response
    if (at.draft) {
      let forked = await storeOf(env.STORE, app.store!, served)(
        '/branches',
        { method: 'POST', body: '{}' },
        KERNEL,
      )
      let { branch } = await forked.json() as { branch: { id: number } }
      let preview = storeOf(env.STORE, app.store!, {
        ...served,
        branch: branch.id,
      })
      let told = await preview('/draft-runtime', {
        method: 'POST',
        body: JSON.stringify({
          eid: app.eid,
          branch: branch.id,
          shows: { draft: DRAFT },
        }),
      }, KERNEL)
      equal(told.status, 200)
      res = await preview(
        '/ws',
        { headers: { upgrade: 'websocket' } },
        vouched({ person: ADA, role: 'owner' }),
      )
    } else {
      res = await apps.fetch(
        visit('/cookbook/api/ws', {
          headers: { cookie: await as(ADA), upgrade: 'websocket' },
        }),
        env,
      )
    }
    equal(res.status, 101)
    await res.body?.cancel()
    let ws = made.at(-1)![1]
    for (let id of ['a', 'b']) {
      await object(app.store!).webSocketMessage(
        ws,
        JSON.stringify({ subscribe: '.nope', id }),
      )
    }
    await settled()
    let broke = filed.filter((row) => row.exception)
    return {
      refused: ws.taken().map((f) => [f.id, f.refused?.message]),
      breaks: broke.map((row) => [
        (row.exception as { value: string }).value,
        (row.error as { tags: { request: string } }).tags.request,
        (row.during as { app: string }).app == app.eid,
      ]),
      from: broke.map((row) => {
        let { version, tags } = row.error as {
          version?: number
          tags: { draft?: string }
        }
        return [version, tags.draft]
      }),
    }
  } finally {
    undo()
  }
}
let mistook = await mistaking({ version: 1 })
let unreleased = await mistaking({ version: 0 })
let drafted = await mistaking({ version: 0, draft: true })
let redrafted = await mistaking({ version: 1, draft: true })
test("a page's watch its store refuses in its own words is filed once as the app's break", () => {
  let said = String(mistook.refused[0]?.[1])
  assert(said.startsWith('no component called nope'), said)
  equal(mistook, {
    refused: [['a', said], ['b', said]],
    breaks: [[said, 'subscribe .nope', true]],
    from: [[1, undefined]],
  })
})
test('a watch refused before the first release files no break, for no page asked it', () => {
  equal(unreleased, { refused: mistook.refused, breaks: [], from: [] })
})
test("a draft's preview files its page's refused watch before the first release", () => {
  let said = String(drafted.refused[0]?.[1])
  assert(said.startsWith('no component called nope'), said)
  equal(drafted.breaks, [[said, 'subscribe .nope', true]])
})
test("a refused watch of a released app's draft is filed as the draft's, not the live version's", () =>
  equal(redrafted.from, [[undefined, DRAFT]]))

// The directory holds no app, so no caller has standing on its own `/ws`, and
// every frame on one is refused: its person's reads are `/person/ws`. A
// socket opened there is refused at its handshake, not admitted and then
// refused on its first frame (#011e217c15).
let directory = await (async () => {
  await using scenario = platform()
  let { env } = scenario
  await seeded(env)
  let undo = installPair()
  try {
    let res = await env.STORE.get(env.STORE.idFromName(PLATFORM_STORE)).fetch(
      new Request('https://store/ws', {
        headers: {
          ...KERNEL,
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          'x-yak-person': ADA,
          upgrade: 'websocket',
        },
      }),
    )
    return [res.status, (await res.json()).error]
  } finally {
    undo()
  }
})()
test('the directory refuses a socket on its own /ws at the handshake', () =>
  equal(directory, [404, 'NotFound']))
