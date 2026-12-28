// deno-lint-ignore-file no-explicit-any
// The doors a connection opens to the outside: its OAuth client, the page where
// a person connects their own, and the webhook it receives.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { integrationEid } from '@yaks/connections'
import { link } from '@yaks/edge'
import type { Bundle } from '@yaks/graph'
import { CALLBACK, CLIENT, comp } from './connection-reads.ts'
import { usable } from '../egress/egress.ts'
import { vaultOf } from './vault.ts'
import {
  asks,
  callback,
  ctxOf,
  hook as receiveHook,
  liveApp,
  posted,
  setup,
  to,
} from './desk_fixture_test.ts'

test('yaks.app’s OAuth client is named by its document, which returns to the callback', async () => {
  let { p: { env } } = await setup()
  let doc = await (await callback({
    env,
    req: new Request(`https://yaks.app${CLIENT}`),
    path: CLIENT,
    space: null,
  }))!.json()
  assertEquals([doc.client_id, doc.redirect_uris], [
    `https://yaks.app${CLIENT}`,
    [`https://yaks.app${CALLBACK}`],
  ])
})

test(
  'a person connects their own account for an app that asks each person, and the space holds only the ask',
  async () => {
    let s = await setup()
    let { app, bob, door, his } = await asks(s, 'Weather', ['api.weather.test'])
    let him = { person: bob, role: null }
    let here = 'https://ada.yaks.app/notes/api/connections/Weather'
    assertEquals(
      to(await door({ person: null, role: null })),
      [303, `https://yaks.app/login?return=${encodeURIComponent(here)}`],
    )
    assertEquals(to(await door(him, undefined, undefined, 'n.io')), [
      303,
      here,
    ])
    assertEquals((await door(him, undefined, '/connections/Mail')).status, 404)
    assert((await (await door(him)).text()).includes('Notes asks each person'))
    assertEquals(
      to(await door(him, posted({ key: 'bob-key' }))),
      [303, 'https://ada.yaks.app/notes/'],
    )
    let [mine] = await his()
    assertEquals(
      [mine.integration, mine.held, mine.each, mine.apps.map((a) => a.title)],
      ['Weather', true, true, ['Notes']],
    )
    assertEquals((await vaultOf(s.p.env).read(mine.eid))?.value, 'bob-key')
    // His own is read by the name the app asks by, and handed to him alone.
    let env = async (who: { person: string | null; role: any }) =>
      (await usable(ctxOf(s.p.env), {
        app: app.eid,
        level: who.role,
        person: who.person,
      })).map((r) => comp(r.link, 'uses').binding)
    assertEquals(
      [await env(him), await env({ person: null, role: 'owner' })],
      [['SKY'], []],
    )
    let [asked] = (await s.shown()).list
    assertEquals([asked.each, asked.own, asked.held], [true, false, false])
    assertEquals(
      await s.post({ do: 'key', connection: asked.eid, key: 'k' }),
      { say: 'Each person connects their own, from the app.', no: true },
    )
  },
)

test(
  'a testing integration is asked for only on a page opened with ?enable=',
  async () => {
    let s = await setup()
    let { bob, door } = await asks(s, 'google-search-console')
    let him = { person: bob, role: null }
    let path = '/connections/google-search-console?enable=google-search-console'
    assertEquals((await door(him)).status, 404)
    assertEquals((await door(him, undefined, path)).status, 200)
    assertEquals(to(await door(him, undefined, path, 'n.io')), [
      303,
      `https://ada.yaks.app/notes/api${path}`,
    ])
  },
)

let signed = async (secret: string, body: string) => {
  let key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  let mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)),
  )
  return 'sha256=' +
    [...mac].map((b) => b.toString(16).padStart(2, '0')).join('')
}

test(
  'a webhook lands in the app that uses the connection, when it is signed',
  async () => {
    let s = await setup()
    await s.post({
      do: 'add',
      integration: 'Hub',
      hosts: 'api.hub.test',
      key: 'whsec',
    })
    let [one] = (await s.shown()).list
    let app = await liveApp(s)
    await s.at.apply([
      link(app.eid, 'uses', one.eid),
      {
        entity: { eid: integrationEid('Hub') },
        integration: { signature: 'github' },
      },
    ] as Bundle[])
    let path = `/_yaks/hooks/notes/${one.eid}`
    let hook = async (headers: Record<string, string>) =>
      (await receiveHook({
        env: s.p.env,
        req: new Request(`https://ada.yaks.app${path}`, {
          method: 'POST',
          body: '{"action":"opened"}',
          headers,
        }),
        path,
        space: 'ada',
      }))!.status
    assertEquals(await hook({ 'x-hub-signature-256': 'sha256=00' }), 401)
    assertEquals(
      await hook({
        'x-hub-signature-256': await signed('whsec', '{"action":"opened"}'),
        'x-github-delivery': 'd1',
      }),
      204,
    )
    let [kept] = s.p.env.stored[app.eid]
    let { source, event, verified } = kept.hook as Record<string, unknown>
    assertEquals([source, event, verified], ['Hub', 'opened', true])
  },
)
