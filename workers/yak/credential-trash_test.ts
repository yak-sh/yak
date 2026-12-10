import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { type Trash, trashOrder, type TrashPage } from '@yaks/graph/trash'
import { d1 } from '../../packages/d1/testing.ts'
import type { Directory } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import {
  restoreCredential,
  retainedCredentials,
  trashedCredential,
} from './credential-trash.ts'
import { vaultOf } from '@yaks/platform/vault'

let setup = async (refused = false) => {
  let env = {
    VAULT: d1(),
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(42))),
  } as unknown as Env
  let vault = vaultOf(env)
  let space = { eid: 'space', slug: 'ada' } as Space
  let row = (eid: string, owner = 'space'): Bundle => ({
    entity: { eid },
    connection: { owner, integration: 'Weather', status: 'connected' },
    secret: { name: eid, value: `secret:${eid}` },
  })
  let live = [row('live'), row('moved', 'other')]
  let former = [row('gone'), row('moved'), row('personal', 'person')]
  for (let eid of ['live', 'gone', 'moved', 'personal']) {
    await vault.seal(eid, { handle: `secret:${eid}`, value: `${eid}-old` })
    await vault.drop(eid)
  }
  await vault.seal('live', { handle: 'secret:live', value: 'live-new' })
  let writes: Bundle[] = []
  let purges: string[][] = []
  let dir = {
    seats: () => Promise.resolve([{ space, own: true }]),
    read: () => Promise.resolve(live),
    trash: () =>
      Promise.resolve([{
        id: 'deleted',
        at: new Date().toISOString(),
        bundles: former,
      }]),
    purgeTrashEntities: (eids: string[]) => {
      purges.push(eids)
      return Promise.resolve()
    },
    apply: ({ entities }: { entities: Bundle[] }) => {
      writes.push(...entities)
      return refused
        ? Promise.reject(new Error('write refused'))
        : Promise.resolve(entities)
    },
  } as unknown as Directory
  return { env, dir, space, vault, writes, purges }
}

let own = await setup(),
  restored = await setup(),
  erased = await setup(),
  failed = await setup(true),
  last = await setup()

test('credential trash follows current ownership and private archived ownership', async () => {
  let { env, dir, space } = own
  assertEquals(
    (await retainedCredentials(env, dir, space, 'person')).map((c) => c.eid)
      .sort(),
    ['gone', 'live', 'personal'],
  )
  assertEquals(
    (await retainedCredentials(env, dir, space)).map((c) => c.eid)
      .sort(),
    ['gone', 'live'],
  )
})

test('restoring a retained credential uses the graph sealing door and keeps its saved version', async () => {
  let { env, dir, space, vault, writes } = restored
  let one = (await retainedCredentials(env, dir, space, 'person')).find((c) =>
    c.eid == 'gone'
  )!
  await restoreCredential(env, dir, one, { person: 'person', role: 'owner' })
  assertEquals(writes[0].connection, one.row.connection)
  assertEquals(writes[0].secret, {
    ...(one.row.secret as object),
    value: 'gone-old',
  })
  assert((await vault.trash()).some((c) => c.id == one.id))
})

test('permanent credential purge removes only the selected saved version', async () => {
  let { env, dir, space, vault, purges } = erased
  let one = (await retainedCredentials(env, dir, space, 'person')).find((c) =>
    c.eid == 'live'
  )!
  assert(await trashedCredential.find(dir, space, one.id, env, 'person'))
  await trashedCredential.act(env, dir, space, one, {
    person: 'person',
    role: 'owner',
  })
  assert(!(await vault.trash()).some((c) => c.id == one.id))
  assertEquals((await vault.read('live'))?.value, 'live-new')
  assertEquals((await vault.trash()).length, 3)
  assertEquals(purges, [])
})

test('a refused restoration keeps its saved credential and current value', async () => {
  let { env, dir, space, vault } = failed
  let one = (await retainedCredentials(env, dir, space, 'person')).find((c) =>
    c.eid == 'live'
  )!
  await assertRejects(
    () => restoreCredential(env, dir, one, { person: 'person', role: 'owner' }),
    Error,
    'write refused',
  )
  assert((await vault.trash()).some((c) => c.id == one.id))
  assertEquals((await vault.read('live'))?.value, 'live-new')
})

test('purging a deleted credential’s final saved version removes its retained graph history', async () => {
  let { env, dir, space, purges } = last
  let one = (await retainedCredentials(env, dir, space, 'person')).find((c) =>
    c.eid == 'gone'
  )!
  await trashedCredential.act(env, dir, space, one, {
    person: 'person',
    role: 'owner',
  })
  assertEquals(purges, [['gone']])
})

let paged = await setup()
await paged.vault.seal('missing-history', {
  handle: 'secret:missing',
  value: 'private',
})
await paged.vault.drop('missing-history')
let past: Trash[] = Array.from({ length: 25 }, (_, n) => ({
  id: `saved-${n}`,
  at: new Date(Date.UTC(2026, 10, 18, 0, 0, 25 - n)).toISOString(),
  bundles: [{ entity: { eid: 'gone' }, secret: { name: `older-${n}` } }],
}))
let disconnectedAt = new Date(Date.UTC(2026, 10, 17)).toISOString()
past.push({
  id: 'needed',
  at: disconnectedAt,
  bundles: [{
    entity: { eid: 'gone' },
    connection: {
      owner: 'space',
      integration: 'Before sign-in',
      status: 'needed',
    },
    secret: { name: 'gone' },
  }],
}, {
  id: 'connection',
  at: disconnectedAt,
  bundles: [
    {
      entity: { eid: 'gone' },
      connection: { owner: 'space', integration: 'Newest', broker: 'nango' },
      secret: { name: 'gone', value: 'secret:gone' },
    },
    {
      entity: { eid: 'personal' },
      connection: { owner: 'person', integration: 'Personal' },
      secret: { name: 'personal', value: 'secret:personal' },
    },
    {
      entity: { eid: 'moved' },
      connection: { owner: 'space', integration: 'Moved' },
      secret: { name: 'moved', value: 'secret:moved' },
    },
  ],
}, {
  id: 'older-owner',
  at: new Date(Date.UTC(2026, 10, 16)).toISOString(),
  bundles: [{
    entity: { eid: 'gone' },
    connection: { owner: 'other', integration: 'Older' },
    secret: { name: 'gone', value: 'secret:gone' },
  }],
})
let pages: { eids: string[]; page: TrashPage }[] = []
let pagedDir = {
  ...paged.dir,
  trash: (eids: string[], page: TrashPage = {}) => {
    pages.push({ eids, page })
    return Promise.resolve(
      past.filter((entry) =>
        (!page.before || trashOrder(entry, page.before) > 0) &&
        entry.bundles.some((b) => eids.includes(b.entity.eid))
      ).slice(0, page.limit ?? 20),
    )
  },
} as unknown as Directory

test('credential ownership is recovered beyond the first twenty archived transactions', async () => {
  let found = await retainedCredentials(
    paged.env,
    pagedDir,
    paged.space,
    'person',
  )
  assertEquals(found.map((one) => one.eid).sort(), ['gone', 'live', 'personal'])
  assertEquals(found.find((one) => one.eid == 'gone')?.integration, 'Newest')
  assertEquals(pages.length, 3)
  assert(
    pages.every(({ eids, page }) =>
      !eids.includes('live') && !eids.includes('moved') && page.limit == 20
    ),
  )
  assertEquals(pages[1].page.before, { id: past[19].id, at: past[19].at })
})
