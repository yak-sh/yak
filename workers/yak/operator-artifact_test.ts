import { attachmentRows } from '@yaks/blob/attachment'
import { edgeEid, link } from '@yaks/edge'
import { seenBy } from '@yaks/operator/operator-access'
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { driver } from '@yaks/durable-object/sql'
import { reclassify } from '@yaks/sqlite'
import { unit } from '@yaks/sqlite/unit'
import { col, eq, select, table, val } from '@yaks/sql'
import { durable } from '../../packages/durable-object/testing.ts'
import { operatorStore } from './operator-store.ts'
import { HUNG_REPAIR, ownerBackfill } from '@yaks/operator/operator-owner-move'

let id = () => crypto.randomUUID()
let ada = id(), bea = id(), cy = id(), space = id()
let request = (eid: string, person: string) => ({
  entity: { eid },
  operator_request: { space, person, channel: 'chat' },
})
let file = (eid: string, address: string) =>
  attachmentRows(eid, [{
    address,
    name: 'notes.png',
    media_type: 'image/png',
    size: 27,
  }])
let view = (
  at: Awaited<ReturnType<typeof operatorStore>>,
  person: string,
  member = true,
) => seenBy(at, { person, member })
let addresses = async (g: ReturnType<typeof view>) =>
  (await g.read('.artifact&.fields=artifact.address')).map((b) => b.entity.eid)
    .sort()

let disk = durable(), store = await operatorStore(disk)
let sent = id(), second = id(), sha = 'a'.repeat(64), other = 'b'.repeat(64)
let own = file(sent, sha), same = file(second, sha)
// Keep two attachments of the first person's bytes on different requests.
let privateRequest = id()
let distinct = file(privateRequest, other)
await store.g.apply([
  request(sent, ada),
  request(second, bea),
  request(privateRequest, ada),
  ...own,
  ...same,
  ...distinct,
], { trusted: true })

test('Operator artifact queries admit the people who used the bytes but no other members or guests', async () => {
  equal(await addresses(view(store, ada)), [sha, other])
  equal(await addresses(view(store, bea)), [sha])
  equal(await addresses(view(store, cy)), [])
  equal(await addresses(view(store, cy, false)), [])
  equal(await addresses(view(store, ada, false)), [sha, other])
  let uses = await view(store, ada).read(
    line`.attachment.artifact=${sha}&.fields=attachment.artifact`,
  )
  equal(uses.map((b) => b.attachment), [{ artifact: sha }])
  equal(await view(store, bea).get([other], ['artifact']), [])
  equal(
    await view(store, bea).get([distinct[1].entity.eid], ['attachment']),
    [],
  )
})

test('removing one use of shared bytes revokes only its reader', async () => {
  await store.g.apply([{ entity: same[1].entity, $delete: true }], {
    trusted: true,
  })
  equal(await addresses(view(store, bea)), [])
  equal(await addresses(view(store, ada)), [sha, other])
  await store.g.apply([request(sent, cy)], { trusted: true })
  equal(await addresses(view(store, ada)), [other])
  equal(await addresses(view(store, cy)), [sha])
})

let pictures = await operatorStore(durable())
let ask = id(), art = 'c'.repeat(64), shared = 'd'.repeat(64), task = id()
let shown = edgeEid(ask, 'shows', art)
await pictures.g.apply([
  {
    entity: { eid: ask },
    task: {},
    decision: {
      question: 'Which cover?',
      choices: [{ label: 'One', description: 'A cover' }, {
        label: 'Two',
        description: 'No cover',
      }],
      recommended: 'One',
    },
    approval_ask: { approval: id() },
    filed: { assignee: ada },
  },
  file(id(), art)[0],
  { ...link(ask, 'shows', art), shows: { choice: 'One' } },
  { entity: { eid: task }, task: {}, doc: { title: 'Space task' } },
  ...file(task, shared),
], { trusted: true })

test('a decision reader can follow its picture; a file on a shared message stays visible to members', async () => {
  equal(await addresses(view(pictures, ada)), [art, shared])
  equal(await addresses(view(pictures, bea)), [shared])
  equal(await addresses(view(pictures, ada, false)), [art])
  equal(await addresses(view(pictures, bea, false)), [])
  let [edge] = await view(pictures, ada).get([shown], ['edge'])
  equal((edge.edge as { to: string }).to, art)
  await pictures.g.apply([{ entity: { eid: ask }, filed: { assignee: bea } }], {
    trusted: true,
  })
  equal(await addresses(view(pictures, ada)), [shared])
  equal(await addresses(view(pictures, bea)), [art, shared])
  await pictures.g.apply([{ entity: { eid: shown }, $delete: true }], {
    trusted: true,
  })
  equal(await addresses(view(pictures, bea)), [shared])
})

let legacyDisk = durable(), legacy = await operatorStore(legacyDisk)
let legacyRequest = id(), historical = 'e'.repeat(64), orphan = 'f'.repeat(64)
await legacy.g.apply([
  request(legacyRequest, ada),
  ...file(legacyRequest, historical),
  file(id(), orphan)[0],
], { trusted: true })
let forgetArtifacts = () => {
  let sql = driver(legacyDisk)
  unit(sql, () => {
    sql.query({
      t: 'delete',
      from: 'owner',
      where: eq(col('entity'), {
        t: 'sub',
        q: select({
          cols: [col('id')],
          from: table('entity'),
          where: eq(col('eid'), val(historical)),
        }),
      }),
    })
    reclassify(sql, [historical])
  })
}
forgetArtifacts()

test('unmigrated artifacts are hidden and the backfill also finds rows left by old code', async () => {
  equal(await addresses(view(legacy, bea)), [])
  equal(await addresses(view(legacy, ada)), [])
  equal(await ownerBackfill(legacy), false)
  equal(await addresses(view(legacy, ada)), [historical])
  equal(await addresses(view(legacy, bea)), [])
  forgetArtifacts()
  equal(await ownerBackfill(legacy), false)
  equal(await addresses(view(legacy, ada)), [historical])
})

// Older attachments can lack an owner even after their message was migrated.
let oldDisk = durable(), old = await operatorStore(oldDisk)
let oldRequest = id(), oldSha = '9'.repeat(64)
let oldFile = file(oldRequest, oldSha)
await old.g.apply([request(oldRequest, ada), ...oldFile], { trusted: true })
unit(driver(oldDisk), () => {
  for (let eid of [oldSha, oldFile[1].entity.eid]) {
    driver(oldDisk).query({
      t: 'delete',
      from: 'owner',
      where: eq(col('entity'), {
        t: 'sub',
        q: select({
          cols: [col('id')],
          from: table('entity'),
          where: eq(col('eid'), val(eid)),
        }),
      }),
    })
  }
  reclassify(driver(oldDisk), [oldSha, oldFile[1].entity.eid])
})
test('backfill restores files whose old attachment has no owner', async () => {
  old.marks!.del(HUNG_REPAIR)
  equal(await addresses(view(old, ada)), [])
  await ownerBackfill(old)
  equal(await addresses(view(old, ada)), [oldSha])
  equal(await addresses(view(old, bea)), [])
})
