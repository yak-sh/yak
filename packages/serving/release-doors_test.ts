// Who an app's file door turns away, before any bytes are read.
import { equal, test } from '@yaks/testing'
import { releaseDoors } from './release-doors.ts'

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
