import { d1 } from '../../packages/d1/testing.ts'
import type { D1Like } from '@yaks/d1'
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import {
  BROWSER_VIEW,
  MANAGED_BROWSER,
} from '@yaks/platform/managed-browser-wire'
import { directoryOf, stamp } from './directory.ts'
import { managedDoor, viewerRef } from './managed-browser.ts'
import { kv, platform, signedInAs } from './testing.ts'

let oauth = kv()
let { env } = platform('managed browser probe', {
  OAUTH_KV: oauth,
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  MANAGED_BROWSER: {
    getByName: () => {
      throw new Error('Unexpected browser lookup')
    },
  },
})
let dir = directoryOf(env.STORE)
let owner = mint()
let member = mint()
let peterson = 'f9e359e0-37cc-4f80-bcc8-0973f06765fb'
let jeff = 'e7f3a4a5-bf3a-43d5-a3d4-8489aa47495d'
let space = await dir.mint(owner, 'checks', 'Checks', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
await stamp(env, {
  entities: [
    { entity: { eid: member }, person: {} },
    {
      entity: { eid: mint() },
      member: { person: member, space, role: 'viewer' },
    },
    ...[[peterson, 'peterson'], [jeff, 'jeff'], [mint(), 'elsewhere']].flatMap(
      ([eid, slug]) => [
        { entity: { eid }, space: { slug, store: slug } },
        {
          entity: { eid: mint() },
          member: { person: owner, space: eid, role: 'owner' },
        },
      ],
    ),
  ],
})
let ownerCookie = await signedInAs(env, owner)
let memberCookie = await signedInAs(env, member)

test('browser connection controls open for the enabled spaces', async () => {
  let controls = (slug: string) =>
    managedDoor(
      new Request(
        'https://yaks.app' + MANAGED_BROWSER + '?space=' + slug,
        { headers: { cookie: ownerCookie } },
      ),
      env,
    )
  for (let slug of ['checks', 'peterson', 'jeff']) {
    let reply = await controls(slug)
    equal(reply.status, 200)
    equal(await reply.json(), { agents: [] })
  }
  equal((await controls('elsewhere')).status, 404)
})

test('a pre-directory OAuth grant can be selected for a browser connection', async () => {
  let id = 'legacy-oauth-grant'
  await oauth.put(
    `grant:${member}:${id}`,
    JSON.stringify({
      id,
      clientId: 'legacy-connector',
      createdAt: Math.floor(Date.now() / 1000),
    }),
  )
  let reply = await managedDoor(
    new Request(
      'https://yaks.app' + MANAGED_BROWSER + '?space=checks',
      { headers: { cookie: memberCookie } },
    ),
    env,
  )
  equal(reply.status, 200)
  equal(await reply.json(), {
    agents: [{ id: 'oauth:' + id, label: 'Connected agent' }],
  })
})

test('a different member cannot open the owner’s browser viewer', async () => {
  let ref = await viewerRef(env, {
    id: mint(),
    connection: mint(),
    call: mint(),
    conversation: mint(),
    person: owner,
    space,
  })
  let reply = await managedDoor(
    new Request(
      'https://yaks.app' + BROWSER_VIEW + '?ref=' + encodeURIComponent(ref),
      {
        headers: {
          cookie: memberCookie,
          origin: 'https://yaks.app',
          upgrade: 'websocket',
        },
      },
    ),
    env,
  )
  equal(reply.status, 404)
})
