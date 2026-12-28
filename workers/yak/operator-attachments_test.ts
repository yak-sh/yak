// A person's files through their Operator store's `/query`
// (@yaks/operator/operator-attachments), under workerd's SQLite: their own and
// nobody else's, whether or not the store's owners are all written yet.
import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { attachmentRows } from '@yaks/blob/attachment'
import { driver } from '@yaks/durable-object/sql'
import {
  attachmentAt,
  attachmentsOf,
  holdsAttachment,
} from '@yaks/operator/operator-attachments'
import { inputOf } from '@yaks/session/intake'
import { CONTENT_CHAT, contentThread } from '@yaks/operator/operator-panel'
import { HUNG_OWNERS, OWNERS } from '@yaks/operator/operator-owner'
import { among, col, oneOf, select, table } from '@yaks/sql'
import { reclassify } from '@yaks/sqlite'
import { unit } from '@yaks/sqlite/unit'
import { durable } from '../../packages/durable-object/testing.ts'
import { asking } from '@yaks/operator/testing-conversations'
import { operatorStore, operatorVocab } from './operator-store.ts'

let id = () => crypto.randomUUID()
// All digits would read as an entity's number.
let addressed = (c: string) => c.repeat(63) + 'a'
let file = (message: string, c: string) =>
  attachmentRows(message, [{
    name: `${c}.pdf`,
    media_type: 'application/pdf',
    address: addressed(c),
  }])

let seeded = async (disk: ReturnType<typeof durable>, state: string) => {
  let store = await operatorStore(disk)
  let [space, ada, bea, app, other] = Array.from({ length: 5 }, id)
  let [root, helper, pending] = [id(), id(), id()]
  let thread = contentThread(space, app, ada)
  let [asked, said, helped, shared, beas, panel] = Array.from({ length: 6 }, id)
  let files = [asked, said, helped, shared, beas, panel]
    .flatMap((message, i) => file(message, 'abcdef'[i]))
  files.push(...file(pending, '0'))
  let request = (eid: string, person: string, rest = {}) => ({
    entity: { eid },
    operator_request: { space, person, channel: 'chat', ...rest },
  })
  let rows = [
    {
      entity: { eid: root },
      session: {},
      operator_session: { space, person: ada },
    },
    { entity: { eid: helper }, session: {}, spawned: { parent: root } },
    request(asked, ada),
    request(beas, bea),
    {
      entity: { eid: thread },
      session: {},
      operator_session: { space, person: ada, content_app: app },
    },
    request(panel, ada, { channel: CONTENT_CHAT, about: app, resume: thread }),
    {
      entity: { eid: inputOf(panel) },
      entry: { session: thread, seq: 1 },
      intake: { item: panel },
    },
    // The first words to another app's panel, no session begun for them.
    request(pending, ada, {
      channel: CONTENT_CHAT,
      about: other,
      resume: contentThread(space, other, ada),
    }),
    { entity: { eid: said }, entry: { session: root, seq: 1 } },
    { entity: { eid: helped }, entry: { session: helper, seq: 1 } },
    { entity: { eid: shared }, task: {}, doc: { title: 'Shared' } },
    ...files,
  ]
  await store.g.apply(rows, { trusted: true })
  if (state != 'finished') {
    let sql = driver(disk)
    // The files' pass runs once every message has its owner.
    let bare = (state == 'files unfinished' ? files : rows)
      .map((b) => b.entity.eid)
    let ids = select({
      cols: [col('id')],
      from: table('entity'),
      where: oneOf(col('eid'), bare),
    })
    unit(sql, () => {
      sql.query({
        t: 'delete',
        from: 'owner',
        where: among(col('entity'), ids),
      })
      reclassify(sql, bare)
      if (state == 'owners unfinished') store.marks!.del(OWNERS)
      store.marks!.del(HUNG_OWNERS)
    })
  }
  return {
    store,
    space,
    ada,
    bea,
    app,
    asked,
    said,
    helped,
    beas,
    panel,
    pending,
    other,
  }
}

for (let state of ['finished', 'files unfinished', 'owners unfinished']) {
  test(`a person reads their own files alone from a store whose passes are ${state}`, async () => {
    using disk = durable()
    let s = await seeded(disk, state)
    let ask = (person: string, contentApp?: string) =>
      asking(s.store, { person, space: s.space, contentApp })
    let names = async (person: string) =>
      (await attachmentsOf(ask(person), person, operatorVocab, '.attachment&*'))
        .map((b) => (b.attachment as { name: string }).name[0]).sort().join('')
    equal(await names(s.ada), '0abcf')
    equal(await names(s.bea), 'e')
    let holds = (person: string, c: string) =>
      holdsAttachment(ask(person), person, addressed(c))
    equal(await holds(s.ada, 'c'), true)
    equal(await holds(s.bea, 'e'), true)
    equal(await holds(s.bea, 'a'), false)
    let opens = async (person: string, message: string, app?: string) =>
      (await attachmentAt(
        ask(person, app),
        person,
        message,
        0,
        !!app,
      ))?.name
    equal(await opens(s.ada, s.asked), 'a.pdf')
    equal(await opens(s.ada, s.helped), 'c.pdf')
    equal(await opens(s.bea, s.asked), undefined)
    // A content panel opens its own conversation's files, and no others.
    equal(await opens(s.ada, s.panel, s.app), 'f.pdf')
    equal(await opens(s.ada, inputOf(s.panel), s.app), undefined)
    equal(await opens(s.ada, s.asked, s.app), undefined)
    equal(await opens(s.ada, s.pending, s.app), undefined)
    equal(await opens(s.ada, s.pending, s.other), '0.pdf')
    let asks = await ask(s.ada, s.app)('.operator_request') as Bundle[]
    equal(asks.map((b) => b.entity.eid), [s.panel])
    equal(await opens(s.ada, s.panel, id()), undefined)
    equal(await opens(s.bea, s.panel, s.app), undefined)
  })
}

test('a store that may write no more for now answers for files once its owners are written, and until then asks to be asked again', async () => {
  let shut = async (state: string) => {
    using disk = durable()
    let { store, space, ada } = await seeded(disk, state)
    let ask = asking({ ...store, waiting: () => 1000 }, { person: ada, space })
    return await holdsAttachment(ask, ada, addressed('a')).catch(String)
  }
  equal(await shut('finished'), true)
  for (let state of ['files unfinished', 'owners unfinished']) {
    equal(String(await shut(state)).includes('Unavailable'), true)
  }
})

test('a content panel reads only its own app’s requests before its store’s owners are written', async () => {
  using disk = durable()
  let { store, space, ada, app, panel } = await seeded(
    disk,
    'owners unfinished',
  )
  let ask = asking(store, { person: ada, space, contentApp: app })
  let rows = await ask('.operator_request') as Bundle[]
  equal(rows.map((b) => b.entity.eid), [panel])
})
