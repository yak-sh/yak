// A retained credential: restored from the Connections page, found only where
// its owner may see it, and its connection's limit kept with it.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Said } from './connection-acts.ts'
import { pageOf } from './connections-page.ts'
import { retainedCredentials, trashedCredential } from './credential-trash.ts'
import { vaultOf } from './vault.ts'
import {
  asks,
  connecting,
  connectionsOf,
  connectionsRow,
  posted,
  run,
  setup,
} from './desk_fixture_test.ts'

let WEATHER = 'https://api.weather.test'

test('a limit outlives disconnecting: restored, the connection still has and shows it', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'k',
  })
  let [one] = (await s.shown()).list
  await run(s, s.person, 'connection_limit', {
    connection: one.eid,
    calls: [`GET ${WEATHER}/days`],
  })
  await s.post({ do: 'disconnect', connection: one.eid })
  let [saved] = await retainedCredentials(s.p.env, s.dir, s.space)
  await s.post({ do: 'restore-credential', retained: saved.id })
  assertEquals((await s.shown()).list[0].calls, [`GET ${WEATHER}/days`])
})

let recoverable = await setup()
await recoverable.post({
  do: 'add',
  integration: 'Weather',
  hosts: 'api.weather.test',
  key: 'sk-before',
})
let recoveredEid = (await recoverable.shown()).list[0].eid
await recoverable.post({
  do: 'key',
  connection: recoveredEid,
  key: 'sk-after',
})
await recoverable.post({ do: 'disconnect', connection: recoveredEid })
let recoveredVersion = (await vaultOf(recoverable.p.env).trash()).findLast((
  one,
) => one.eid == recoveredEid)!

test('the Connections page restores a chosen old key after its connection was removed', async () => {
  let s = recoverable
  let rows = await connectionsOf(s.p.env, s.space, s.person, { trash: true })
  assert(rows.trash!.some((one) => one.id == recoveredVersion.id))
  assertEquals(
    await s.post({ do: 'restore-credential', retained: recoveredVersion.id }),
    {
      say:
        "Weather's saved credential is restored. Its connection is available on this page.",
      no: false,
    },
  )
  assertEquals((await vaultOf(s.p.env).read(recoveredEid))?.value, 'sk-before')
  assert(
    (await vaultOf(s.p.env).trash()).some((one) =>
      one.id == recoveredVersion.id
    ),
  )
  assertEquals(
    (await s.shown()).list.find((one) => one.eid == recoveredEid)?.held,
    true,
  )
})

let personalTrash = await setup()
let personalWho = { person: personalTrash.person, role: 'owner' } as const
let [homeSeat] = await personalTrash.dir.seats(personalWho.person, 'owner')
await personalTrash.at.apply([
  { entity: { eid: homeSeat.seat }, member: { own: true } },
  {
    entity: { eid: '$sibling' },
    doc: { title: 'Sibling' },
    space: { slug: 'sibling', store: 'sibling' },
  },
  {
    entity: { eid: '$seat' },
    member: { space: '$sibling', person: personalWho.person, role: 'owner' },
  },
])
let sibling = (await personalTrash.dir.space('sibling'))!
let personalDoor = await asks(personalTrash, 'Weather', ['api.weather.test'])
assertEquals(
  (await personalDoor.door(personalWho, posted({ key: 'personal-key' })))
    .status,
  303,
)
let personalPage = async (space: typeof sibling) =>
  pageOf([
    await connectionsRow(
      personalTrash.p.env,
      personalTrash.dir,
      personalWho,
      space,
      'trash=1',
    ),
  ])!
let personalEid = (await personalPage(personalTrash.space)).list
  .find((one) => one.own)!.eid
await personalTrash.post({ do: 'disconnect', connection: personalEid })
let personalVersion = (await vaultOf(personalTrash.p.env).trash()).find((one) =>
  one.eid == personalEid
)!

test('a personal credential can only be found and restored in its owner’s home space', async () => {
  let { p: { env }, dir, post, space } = personalTrash
  let form = { do: 'restore-credential', retained: personalVersion.id }
  assertEquals((await personalPage(space)).trash?.map((one) => one.id), [
    personalVersion.id,
  ])
  assertEquals((await personalPage(sibling)).trash, [])
  assertEquals(
    await connecting(
      new Request('https://yaks.app/manage/sibling/connections'),
      env,
      sibling,
      personalWho,
      posted(form).body,
    ),
    {
      say: 'The saved credential is no longer available in the space.',
      no: true,
    },
  )
  assertEquals(
    await trashedCredential.find(
      dir,
      sibling,
      personalVersion.id,
      env,
      personalWho.person,
    ),
    null,
  )
  assertEquals((await post(form) as Said).no, false)
  assertEquals(
    (await personalPage(space)).list.find((one) => one.eid == personalEid)?.own,
    true,
  )
  assertEquals((await personalPage(sibling)).list, [])
})
