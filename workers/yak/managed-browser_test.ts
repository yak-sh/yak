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
import { platform, signedInAs } from './testing.ts'

let { env } = platform('managed browser probe', {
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
  ],
})
let ownerCookie = await signedInAs(env, owner)
let memberCookie = await signedInAs(env, member)

test('a space owner can open their browser connection controls', async () => {
  let reply = await managedDoor(
    new Request(
      'https://yaks.app' + MANAGED_BROWSER + '?space=checks',
      { headers: { cookie: ownerCookie } },
    ),
    env,
  )
  equal(reply.status, 200)
  equal(await reply.json(), { agents: [] })
})

test('a different member cannot open the owner’s browser viewer', async () => {
  let ref = await viewerRef(env, {
    id: mint(),
    connection: mint(),
    call: mint(),
    conversation: mint(),
    person: owner,
    space,
    until: Date.now() + 60_000,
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
