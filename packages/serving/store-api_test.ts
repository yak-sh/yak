// Who an app's HTTP doors turn away, before its store or its files are asked.
import { equal, test } from '@yaks/testing'
import { storeApis } from './store-api.ts'

let reached: string[] = []
let { storeApi } = storeApis({
  store: () => () => {
    throw new Error('the store was asked')
  },
  blobDoor: (_: unknown, __: unknown, ___: unknown, app: { slug: string }) => {
    reached.push(app.slug)
    return Promise.resolve(new Response('kept'))
  },
  named: () => Promise.resolve({}),
  belowFloor: () => Promise.resolve(null),
} as never)
let dir = { invite: () => Promise.resolve(null) }
let space = { eid: 's', slug: 'ada' }
let app = { eid: 'a', slug: 'menu', access: 'private' }

// A request at the app's `./api<path>` by `person`, who holds `role` on it.
let ask = async (
  path: string,
  method: string,
  person: string | null,
  role: string | null,
) => {
  let res = await storeApi(
    new Request(`https://ada.yaks.app/menu/api${path}`, {
      method,
      ...method == 'POST' ? { body: '[]' } : {},
    }),
    {} as never,
    dir as never,
    space as never,
    app as never,
    path.split('?')[0],
    { person, role, via: null } as never,
    {} as never,
    '/menu/',
  )
  let body = await res.text()
  return [res.status, res.ok ? body : JSON.parse(body).error.code]
}

let sha = 'a'.repeat(64)

test("a stranger's upload is refused before any bytes are kept", async () => {
  equal(await ask('/blob', 'POST', 'eve', null), [403, 'not_a_writer'])
  equal(await ask('/blob', 'POST', null, null), [401, 'not_a_writer'])
  equal(reached, [])
})

test('someone with no standing on a private app reads and writes nothing there', async () => {
  equal(await ask('/query?.doc', 'GET', 'ana', null), [403, 'not_a_reader'])
  equal(await ask('/apply', 'POST', 'ana', null), [403, 'not_a_writer'])
  equal(await ask(`/blob/${sha}`, 'GET', 'ana', null), [403, 'not_a_reader'])
  equal(await ask('/apply', 'POST', 'vic', 'viewer'), [403, 'not_a_writer'])
  equal(reached, [])
})

test('someone who may write an app uploads to it', async () => {
  equal(await ask('/blob', 'POST', 'ana', 'editor'), [200, 'kept'])
})
