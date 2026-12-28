import { clock, equal, test, tick } from '@yaks/testing'
import { KERNEL } from '@yaks/store/meta'
import { ACROSS } from '@yaks/store/door'
import {
  ServingCopy,
  ServingCopyUnavailable,
} from '@yaks/durable-object/serving-copy'
import { within } from '@yaks/workerd/defects'
import { declared } from './directory-fixture.ts'
import { ownedBy } from '../../packages/directory/testing.ts'
import {
  appStore,
  directory,
  fetch as directoryFetch,
  storeName,
} from './directory.ts'
import type { ServingCopyDoor } from '@yaks/directory/directory-copy'
import { preparedPlatform } from './testing.ts'

let rpc =
  <A extends unknown[], T>(work: (...args: A) => T) =>
  (...args: A): Promise<T> => Promise.resolve().then(() => work(...args))

test('paused signed Store reads keep their policy, identity and committed data', async () => {
  let copies = new Map<string, ServingCopyDoor>()
  await using p = preparedPlatform('signed store copy', {
    SERVING_COPY: {
      idFromName: (name) => name,
      get: (id) => {
        let existing = copies.get(String(id))
        if (existing) return existing
        let core = new ServingCopy({
          persistence: { read: () => undefined, write: () => {} },
        })
        let door: ServingCopyDoor = {
          begin: rpc(core.begin.bind(core)),
          revision: rpc(() => core.revision),
          settle: rpc(core.settle.bind(core)),
          finish: rpc(core.finish.bind(core)),
          current: rpc(core.current.bind(core)),
          valid: rpc(core.valid.bind(core)),
          put: rpc(core.put.bind(core)),
          publish: rpc(core.publish.bind(core)),
          read: rpc((key: string) => {
            try {
              return core.read(key)
            } catch (error) {
              if (error instanceof ServingCopyUnavailable) return null
              throw error
            }
          }),
          get: async (key) => (await door.read!(key))?.body ?? null,
        }
        copies.set(String(id), door)
        return door
      },
    },
  })
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let space = await ownedBy(dir, crypto.randomUUID(), 'signed-store-copy')
  let appId = crypto.randomUUID()
  let peerId = crypto.randomUUID()
  let person = crypto.randomUUID()
  let grant = crypto.randomUUID()
  let peerGrant = crypto.randomUUID()
  await dir.stamp({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: appId },
        app: {
          slug: 'private',
          version: 1,
          space: space.eid,
          access: 'private',
        },
      },
      {
        entity: { eid: grant },
        grant: { app: appId, person, access: 'viewer' },
      },
      {
        entity: { eid: peerId },
        app: { slug: 'peer', version: 1, space: space.eid, access: 'private' },
      },
      {
        entity: { eid: peerGrant },
        grant: { app: peerId, person, access: 'viewer' },
      },
    ],
  })
  let app = (await dir.app(space, 'private'))!
  await declared(p.env, space, app)
  let name = storeName(space, app)
  let eid = crypto.randomUUID()
  let wrote = async (title: string) => {
    let answer = await appStore(p.env.STORE, space, app, p.env)('/apply', {
      method: 'POST',
      body: JSON.stringify([{ entity: { eid }, doc: { title } }]),
    }, KERNEL)
    equal(answer.status, 200, await answer.text())
  }
  await wrote('first answer')

  let time = clock(), paused = false
  let primary = p.env.STORE
  let door = appStore(
    {
      idFromName: (at) => primary.idFromName(at),
      get: (key, opts) => ({
        fetch: (req) =>
          paused && key == name
            ? new Promise<Response>((_, fail) => {
              req.signal.addEventListener(
                'abort',
                () => fail(req.signal.reason),
              )
            })
            : primary.get(key, opts).fetch(req),
      }),
    },
    space,
    app,
    { ...p.env, CLOCK: time },
  )
  let read = async (
    viewer = person,
    line = `.doc&.entity.eid=${eid}&.fields=doc.title`,
  ) => {
    let work = within(
      {},
      {},
      () =>
        door(`/query?q=${encodeURIComponent(line)}`, {}, {
          'x-yak-person': viewer,
          'x-yak-role': 'viewer',
          [ACROSS]: '1',
        }),
      time,
    )
    if (paused) {
      await time.advance(5_000)
      await tick()
      await time.advance(5_000)
    }
    let answer = await work
    return {
      status: answer.status,
      body: await answer.text(),
    }
  }
  let first = await read()
  equal(first.status, 200)
  await p.settled()
  // A dry run on an app whose copy is open takes no fence and keeps nothing.
  let checked = await appStore(p.env.STORE, space, app, p.env)(
    '/apply?check=1',
    {
      method: 'POST',
      body: JSON.stringify([{ entity: { eid }, doc: { title: 'checked' } }]),
    },
    KERNEL,
  )
  equal(checked.status, 200, await checked.text())
  equal(await read(), first)
  await p.settled()
  paused = true
  equal(await read(), first)
  equal((await read(crypto.randomUUID())).status, 504)
  paused = false
  await wrote('second answer')
  paused = true
  equal((await read()).status, 504)
  paused = false
  let second = await read()
  equal(second.status, 200)
  equal(JSON.parse(second.body)[0].doc.title, 'second answer')
  await p.settled()
  paused = true
  equal(await read(), second)

  // The app now borrows a peer's word. The caller's role on the app is still
  // viewer and its own data epoch does not move on the peer's next write.
  paused = false
  let peer = (await dir.app(space, 'peer'))!
  let vocab = {
    $defs: {
      stock: {
        component: true,
        type: 'object',
        properties: { value: { type: 'string' } },
      },
    },
  }
  let post = async (to: typeof app, path: string, body: unknown) => {
    let res = await appStore(p.env.STORE, space, to, p.env)(path, {
      method: 'POST',
      body: JSON.stringify(body),
    }, KERNEL)
    equal(res.status, 200, await res.text())
  }
  await post(peer, '/vocab', vocab)
  await declared(p.env, space, peer, { vocab, tools: {} })
  await post(app, '/uses', { stock: 'peer' })
  let item = crypto.randomUUID()
  let line = '.stock&.fields=stock.value'
  let stock = (value: string) =>
    post(peer, '/apply', [{ entity: { eid: item }, stock: { value } }])
  let stockRead = async (value: string) => {
    let answer = await read(person, line)
    equal(answer.status, 200, answer.body)
    equal(JSON.parse(answer.body)[0].stock.value, value)
  }
  await stock('old price')
  await stockRead('old price')
  await p.settled()
  await stock('new price')
  paused = true
  equal((await read(person, line)).status, 504)
  paused = false
  await stockRead('new price')
  await p.settled()
  await dir.stamp({ entities: [{ entity: { eid: peerGrant }, $delete: true }] })
  paused = true
  equal((await read(person, line)).status, 504)
  paused = false
  equal((await read(person, line)).status, 403)
  equal(await read(), second)
  await p.settled()
  paused = true
  await dir.stamp({ entities: [{ entity: { eid: grant }, $delete: true }] })
  equal((await read()).status, 504)
})
