// The directory this Worker composes, put back to an earlier copy and
// reconciled with a later one: its own schema, journal and derived words.
import {
  type Changes,
  changes,
  closing,
  type Copy,
  replay,
  tallied,
} from '@yaks/directory/reconcile'
import { stagedStore } from '@yaks/directory/restore-stores'
import { objectBackup } from '@yaks/durable-object/backup'
import { restored } from '@yaks/durable-object/snapshot'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { PLATFORM_SPACE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { open } from '@yaks/sqlite/db'
import { cleanup, equal, ok, test } from '@yaks/testing'
import { ownedBy } from '../../packages/directory/testing.ts'
import { directoryWords } from './directory-words.ts'
import { directory, fetch as directoryFetch } from './directory.ts'
import { platform } from './testing.ts'

let still = ({ born, put, deleted, erased, dropped }: Changes) =>
  ![born, put, deleted, erased, dropped].some((all) => all.length)

test("the composed directory's later changes land on its earlier copy", async () => {
  await using p = platform('reconcile probe')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let copy = async (): Promise<Copy> => {
    await p.settled()
    let { body } = await objectBackup(
      p.states.get(PLATFORM_OBJECT)!.storage,
      { op: 'copy' },
    )
    let sql = open(':memory:')
    cleanup(() => sql.close())
    await restored(sql, body!)
    return { sql, graph: stagedStore(sql, () => directoryWords(sql)).graph() }
  }
  let id = () => crypto.randomUUID()
  let space = await ownedBy(dir, id(), 'reconciled')
  let [bo, cy, app, seat, grant, link, later] = Array.from({ length: 7 }, id)
  let until = '2036-01-01T00:00:00.000Z'
  await dir.stamp({
    entities: [
      { entity: { eid: bo }, person: {} },
      {
        entity: { eid: seat },
        member: { space: space.eid, person: bo, role: 'editor' },
      },
      {
        entity: { eid: app },
        app: { slug: 'notes', version: 1, space: space.eid, access: 'public' },
        doc: { title: 'Notes' },
      },
      { entity: { eid: grant }, cli_grant: { person: bo, id: 'one', until } },
      {
        entity: { eid: link },
        standing_link: { person: bo, id: 'two', until },
      },
    ],
  })
  let was = await copy()
  await dir.stamp({
    entities: [
      { entity: { eid: seat }, $delete: true },
      {
        entity: { eid: app },
        app: { access: 'private' },
        doc: { title: 'Kept' },
      },
      { entity: { eid: grant }, cancelled: {} },
      { entity: { eid: link }, cancelled: {} },
      { entity: { eid: cy }, person: {} },
      {
        entity: { eid: later },
        member: { space: space.eid, person: cy, role: 'viewer' },
      },
    ],
  })
  let now = await copy()

  let found = await changes(was, now)
  await replay(was.graph, found)
  let left = await changes(was, now)
  ok(still(left), JSON.stringify([tallied(left), left]).slice(0, 2000))
  let rows = new Map(
    (await was.graph.get([seat, app, grant, link, later]))
      .map((b) => [b.entity.eid, b]),
  )
  ok(rows.get(seat)!.tombstone)
  ok(rows.get(grant)!.cancelled && rows.get(link)!.cancelled)
  equal((rows.get(app)!.app as { access: string }).access, 'private')
  ok(rows.get(later)!.member)
  // The journal tells each change once more, as the replay's own.
  ok(
    (await was.graph.read(line`._change.target=${app}&._change.component=app`))
      .length >= 2,
  )

  // Closed, an unanswered offer goes, and a tunnel shuts without its space.
  let offer = id()
  await was.graph.apply([
    {
      entity: { eid: offer },
      app_transfer: {
        app,
        from: space.eid,
        to: space.eid,
        giver: bo,
        recipient: cy,
      },
    },
    {
      entity: { eid: space.eid },
      tunnel: { id: 'made-up', service: 'made-up' },
    },
  ], { trusted: true })
  let [held] = await was.graph.read(line`.space.store=${PLATFORM_SPACE}`)
  let yak = held?.entity.eid ?? id(), root = id(), rootSeat = id()
  await was.graph.apply([
    ...held ? [] : [{
      entity: { eid: yak },
      space: { slug: PLATFORM_SPACE, store: PLATFORM_SPACE },
    }],
    { entity: { eid: root }, person: {} },
    {
      entity: { eid: rootSeat },
      member: { space: yak, person: root, role: 'owner' },
    },
  ], { trusted: true })
  await replay(was.graph, (await closing(was, [rootSeat])).changes)
  let shut = new Map(
    (await was.graph.get([offer, space.eid, later]))
      .map((b) => [b.entity.eid, b]),
  )
  ok(shut.get(offer)!.tombstone && shut.get(later)!.tombstone)
  ok(shut.get(space.eid)!.space && shut.get(space.eid)!.tunnel_trashed)
})
