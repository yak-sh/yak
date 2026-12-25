// An app's release doors: who its file door turns away before any bytes are
// read, and who is given an image of its splash.
import { equal, test } from '@yaks/testing'
import { bucket } from '@yaks/maps/testing'
import { releaseDoors } from './release-doors.ts'
import { splashPrefix } from './splash.ts'

let door = releaseDoors({} as never)
let app = { eid: 'a', slug: 'menu', access: 'open' }

// A `PUT ./api/files/index.html` by someone with `who`'s standing on the app.
let put = async (who: object) => {
  let res = await door(
    {
      req: new Request('https://ada.yaks.app/menu/api/files/index.html', {
        method: 'PUT',
        body: '<h1>mine now</h1>',
      }),
      path: '/files/index.html',
      app,
      who,
      refuse: () => Promise.resolve(new Response(null, { status: 403 })),
    } as never,
    {} as never,
    {} as never,
    '/menu/',
    () => Promise.resolve(null),
  )
  return res!.status
}

test("a guest writes an app's data and never its files", async () => {
  equal(await put({ person: 'ana', role: 'editor', guest: true }), 403)
  equal(await put({ person: 'vic', role: 'viewer' }), 403)
  equal(await put({ person: null, role: null }), 403)
})

type Door = ReturnType<typeof releaseDoors>

let KEY = '0123456789abcdef'
let PNG = new Uint8Array([137, 80, 78, 71])
let SPACE = { slug: 'ada', store: 'ada' }
let APP = { eid: 'box', slug: 'box' }
let files = bucket({
  [`${splashPrefix(SPACE, APP)}${KEY}/icon-512.png`]: PNG,
})
let BLOBS = {
  ...files,
  head: async (key: string) => {
    let got = await files.get(key)
    return got && { size: got.size, etag: got.etag }
  },
}
let ask = async (access: string, role: string | null, method = 'GET') => {
  let path = `/splash/${KEY}/icon-512.png`
  let refusal = (status: number, code: string) =>
    Response.json({ code }, { status })
  let res = await door(
    {
      env: { BLOBS },
      req: new Request(`https://ada.yaks.app/box/api${path}`, { method }),
      path,
      space: SPACE,
      app: { ...APP, access },
      who: { role },
      refuse: (code: string) => refusal(401, code),
      json: refusal,
    } as unknown as Parameters<Door>[0],
    {} as Parameters<Door>[1],
    {} as Parameters<Door>[2],
    '/box/',
    () => Promise.resolve(null),
  )
  return res!
}

test('anyone holding the address of an open app is given its splash for good', async () => {
  let res = await ask('public', null)
  equal(res.status, 200)
  equal(res.headers.get('cache-control')!.includes('immutable'), true)
  equal(new Uint8Array(await res.arrayBuffer()), PNG)
})

test('a private app gives its splash to nobody outside it', async () => {
  equal((await ask('private', null)).status, 401)
  equal((await ask('private', 'viewer')).status, 200)
})

test('a splash image is only read', async () =>
  equal((await ask('public', null, 'POST')).status, 405))
