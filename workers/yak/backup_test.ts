// The nightly backup over the directory this Worker composes: its schema is
// one a snapshot takes and the inventory reads, and nothing runs until it is
// switched on.
import {
  inventoryLast,
  inventoryReading,
} from '@yaks/directory/backup-inventory'
import { omitting } from '@yaks/backup/exclusions'
import { scrubDirectory } from '@yaks/directory/scrub'
import {
  objectBackup,
  restoreObject,
  type RestoreStorage,
} from '@yaks/durable-object/backup'
import {
  restored,
  snapshot,
  snapshotReader,
} from '@yaks/durable-object/snapshot'
import type { StagedStore } from '@yaks/directory/restore-platform'
import { owedAcross, settleAcross } from '@yaks/directory/restore-settle'
import { stagedGraphs, stagedStore } from '@yaks/directory/restore-stores'
import { system } from '@yaks/fp'
import type { StoreAddress } from '@yaks/directory/restore'
import { open } from '@yaks/sqlite/db'
import { cleanup, equal, test, until } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { durable } from '../../packages/durable-object/testing.ts'
import type { Env } from './env.ts'
import { handler } from './kernel.ts'
import { Store } from './graph.ts'
import { connector } from './probe.ts'
import { stagedWords } from './restore-words.ts'
import { ownedBy } from '../../packages/directory/testing.ts'
import { directory, fetch as directoryFetch } from './directory.ts'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { ai, platform, signedInAs } from './testing.ts'
import { backups } from './upkeep.ts'

test("the directory's own schema is copied, and names every store", async () => {
  await using p = platform('backup probe')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let space = await ownedBy(dir, 'backup-owner', 'backup')
  await dir.apply({
    entities: [{
      entity: { eid: '$app' },
      app: {
        slug: 'notes',
        version: 1,
        space: space.eid,
        store: 'backup/notes.123456',
        access: 'public',
      },
      doc: { title: 'Notes' },
    }],
  })
  let app = (await dir.app(space, 'notes'))!
  // Two in the trash, which have no slug; one is older than store handles.
  let kept = crypto.randomUUID(), older = crypto.randomUUID()
  for (
    let [eid, slug, store] of [[kept, 'kept', 'backup/kept.1'], [
      older,
      'older',
    ]]
  ) {
    await dir.stamp({
      entities: [{
        entity: { eid },
        app: { version: 1, space: space.eid, access: 'public', store },
        former: { slug },
        trashed: {},
      }],
    })
  }
  await p.settled()
  let response = await objectBackup(p.states.get(PLATFORM_OBJECT)!.storage, {
    op: 'copy',
    tablesLast: inventoryLast,
  })
  equal(response.status, 200)
  let reader = snapshotReader(), inventory = inventoryReading()
  for await (let chunk of response.body!) {
    for (let line of reader.read(chunk)) inventory.read(line)
  }
  reader.close()
  equal(inventory.addresses().filter((a) => a.space == space.eid), [
    { kind: 'operator', handle: space.eid, space: space.eid },
    {
      kind: 'app',
      app: app.eid,
      space: space.eid,
      handle: 'backup/notes.123456',
    },
    { kind: 'app', app: kept, space: space.eid, handle: 'backup/kept.1' },
    { kind: 'app', app: older, space: space.eid, handle: 'backup/older' },
  ])
})

test('what was erased since the cut leaves the composed directory', async () => {
  await using p = platform('scrub probe')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let gone = await ownedBy(dir, 'scrub-owner', 'scrubbed')
  let kept = await ownedBy(dir, 'scrub-other', 'standing')
  let app = crypto.randomUUID(), file = crypto.randomUUID()
  await dir.stamp({
    entities: [{
      entity: { eid: app },
      app: { slug: 'notes', version: 1, space: gone.eid, access: 'public' },
      doc: { title: 'Notes' },
    }, { entity: { eid: file }, written: { app, path: 'index.html' } }],
  })
  await p.settled()
  let { graph } = await new Store(p.states.get(PLATFORM_OBJECT)!, p.env).door
  let addresses = [
    { kind: 'space', id: gone.eid },
    { kind: 'app', id: app },
    { kind: 'person', id: 'scrub-owner' },
  ]
  let exclusions = { addresses, through: 3, omits: omitting(addresses) }
  let all = [gone.eid, app, file, 'scrub-owner']
  for (let _ of [1, 2]) {
    equal(await scrubDirectory(graph, exclusions), { unplaced: [] })
    equal((await graph.get(all)).filter((b) => !b.tombstone), [])
    equal(await graph.storage.trash!(all), [])
  }
  equal((await graph.get([kept.eid]))[0].space != null, true)
})

test('the nightly backup does nothing until it is switched on', async () => {
  await using p = platform('backup off')
  equal(p.env.BACKUP, undefined)
  equal((await backups(p.env).step()).value, { more: false })
})

// A kernel over `p`, asked as the runtime asks it.
let kernelOf = (p: ReturnType<typeof platform>) => ({
  host: 'yaks.app',
  at: (host: string, path: string, init: RequestInit = {}) =>
    within(
      p.env,
      {},
      () => handler.fetch(new Request(`https://${host}${path}`, init), p.env),
      undefined,
      { retain: p.hold },
    ),
})

test('a fresh kernel and its Operator serve a restored night, sending nothing it owed', async () => {
  let secret = 'restored night', person = crypto.randomUUID()
  let model = ai([{ text: 'Water the ferns.' }]) as Env['AI']
  let source = platform(secret, { AI: model })
  let dir = directory({ fetch: (r) => directoryFetch(r, source.env) })
  let space = await ownedBy(dir, person, 'restored')
  let say = async (p: typeof source, words: string) =>
    await connector(kernelOf(p) as never, await signedInAs(p.env, person))
      .tool('operator_chat', { space: 'restored', say: words })
  await say(source, 'Remember the ferns')
  await source.settled()
  let builder = `builder ${space.eid}`
  let addresses: [StoreAddress, string][] = [
    [{ kind: 'directory', handle: 'yak/platform' }, PLATFORM_OBJECT],
    [{ kind: 'operator', handle: space.eid, space: space.eid }, builder],
  ]

  // Stage and settle both stores through the code the owner's command runs.
  let staged = new Map<StoreAddress, StagedStore>(), sides = new Map()
  for (let [address, name] of addresses) {
    let copy = await objectBackup(source.states.get(name)!.storage, {
      op: 'copy',
    })
    let sql = open(':memory:')
    cleanup(() => sql.close())
    sides.set(address, await restored(sql, copy.body!))
    staged.set(address, stagedStore(sql, () => stagedWords(address, sql)))
  }
  let graphs = stagedGraphs(staged)
  let letter = crypto.randomUUID()
  await graphs[1][1].apply([{
    entity: { eid: letter },
    effect: {
      handler: 'mail_post',
      target: space.eid,
      kind: 'created',
      state: 'pending',
      attempts: 0,
      at: new Date().toISOString(),
    },
  }], { trusted: true })
  let owed = await owedAcross(graphs, Date.now())
  equal(
    [...owed.values()].flat().some(({ eid }) => eid == letter),
    true,
  )
  await settleAcross(graphs, owed, Date.now())

  // Every other object of the new platform is empty.
  let next = ai([{ text: 'You asked about ferns.' }])
  let target = platform(secret, { AI: next as Env['AI'] })
  let fill = async (address: StoreAddress, storage: RestoreStorage) => {
    let { at, beside } = sides.get(address)
    let taken = await snapshot(staged.get(address)!.sql, {
      clock: { ...system, now: () => at },
      beside: () => beside,
      isolated: true,
    })
    if (taken.refused != null) throw new Error(taken.refused)
    await restoreObject(storage, taken.body)
  }
  let [[directoryAt], [operatorAt]] = addresses
  using empty = durable()
  await fill(directoryAt, empty as unknown as RestoreStorage)
  target.object(PLATFORM_OBJECT, empty.checkpoint())
  target.builder(space.eid)
  let held = target.states.get(builder)!.storage
  await fill(operatorAt, held as unknown as RestoreStorage)
  equal(await held.getAlarm(), null)

  await say(target, 'What did I ask you to remember?')
  await until(async () => {
    await target.settled()
    return next.asked.length > 0
  }, { timeout: 10_000 })
  let page = await kernelOf(target).at('yaks.app', '/restored', {
    headers: { cookie: await signedInAs(target.env, person) },
    redirect: 'manual',
  })
  equal(page.status, 200)
  let read = async (q: string) =>
    await (await target.builder(space.eid).fetch(
      new Request(`https://builder/api/query?q=${encodeURIComponent(q)}`, {
        headers: {
          'x-yak-person': person,
          'x-space-eid': space.eid,
          'x-yak-kernel': '1',
        },
      }),
    )).json()
  let words = JSON.stringify(await read('.entry&.content&?content'))
  equal(words.includes('Remember the ferns'), true)
  let [run] = await read(`.entity.eid=${letter}&?effect`)
  equal(run?.effect?.state, 'failed')
})
