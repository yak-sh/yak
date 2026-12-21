// The browser can open the shared Operator call only as a signed-in writer
// on the chat origin. The Builder, as for the Operator's other sockets,
// takes the person and space vouched for by the kernel.
import { equal, test } from '@yaks/testing'
import { operatorAnswer } from './operator-page.ts'
import type { Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import { mint } from '@yaks/graph'

let person = mint()
let space = { eid: mint(), slug: 'choir' } as Space

test('the browser call uses the Operator socket with only the kernel’s vouch', async () => {
  let received: Request[] = []
  let ids: string[] = []
  let env = {
    BUILDER: {
      idFromName: (id: string) => (ids.push(id), id),
      get: () => ({
        fetch: (req: Request) => {
          received.push(req)
          return Promise.resolve(new Response(null, { status: 204 }))
        },
      }),
    },
  } as unknown as Env
  let at = 'https://yaks.app/manage/choir/operator?voice=1&app=music'
  let ask = async (origin: string, role: 'owner' | 'viewer', upgrade = true) =>
    (await operatorAnswer(
      new Request(at, {
        headers: {
          origin,
          ...upgrade ? { upgrade: 'websocket' } : {},
          'x-yak-person': mint(),
          'x-yak-call': 'not a ticket',
        },
      }),
      env,
      space,
      { person, role },
    ))!.status
  equal(await ask('https://another.example', 'owner'), 403)
  equal(await ask('https://yaks.app', 'viewer'), 403)
  equal(await ask('https://yaks.app', 'owner', false), 426)
  equal(await ask('https://yaks.app', 'owner'), 204)
  equal(ids, [space.eid])
  let [request] = received
  let door = new URL(request.url)
  equal(door.pathname, '/operator/voice')
  equal(door.searchParams.get('app'), 'music')
  equal(request.headers.get('x-yak-person'), person)
  equal(request.headers.has('x-yak-call'), false)
})

test('a panel calls by voice, an app’s about its app, and only for a writer', async () => {
  let received: Request[] = []
  let env = {
    BUILDER: {
      idFromName: (id: string) => id,
      get: () => ({
        fetch: (req: Request) => {
          received.push(req)
          return Promise.resolve(new Response(null, { status: 204 }))
        },
      }),
    },
  } as unknown as Env
  let ask = async (
    panel: Parameters<typeof operatorAnswer>[4],
    query = '?voice=1&rtc=',
    role: 'owner' | 'viewer' = 'owner',
  ) =>
    (await operatorAnswer(
      new Request('https://yaks.app/_operator-panel' + query, {
        headers: { origin: 'https://yaks.app', upgrade: 'websocket' },
      }),
      env,
      space,
      { person, role },
      panel,
    ))?.status
  let lent = {
    origin: 'chrome-extension://' + 'a'.repeat(32),
    lent: true as const,
  }
  let music = { origin: 'https://choir.yaks.app', app: 'music' }
  equal(await ask(lent), 204)
  equal(await ask(music), 204)
  equal(await ask(music, '?voice=1', 'viewer'), 403)
  equal(await ask(music, '?voice=1&app=other'), undefined)
  equal(
    received.map((r) => new URL(r.url).searchParams.get('app')),
    [null, 'music'],
  )
})
