// Whose each entity of the Operator's store is, kept by its rule
// (@yaks/operator/operator-owner): through creation and every change along the paths an
// owner is named on, the kept owner admits for each person what the paths
// themselves admit, and a person's whole `.session` read answers under
// workerd's SQLite.
import { short } from '@yaks/id'
import { SUMMARIES } from './operator-summary-move.ts'
import { line, sub } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { type Bundle, graph, signed, type Tool } from '@yaks/graph'
import { runner, toolEid } from '@yaks/tools'
import { Interrupted } from '@yaks/tools/errors'
import { labelStored } from '@yaks/vocab'
import { storage } from '@yaks/durable-object/store'
import { operatorMemory } from './testing.ts'
import { operatorStore, operatorVocab } from './fixtures/durable.ts'
import { durable } from '../durable-object/testing.ts'
import { driver } from '@yaks/durable-object/sql'
import { col, select, table } from '@yaks/sql'
import { reclassify } from '@yaks/sqlite'
import { unit } from '@yaks/sqlite/unit'
import { snapshot } from '../sqlite/testing.ts'
import { seenBy } from './operator-access.ts'
import { HUNG_OWNERS, OWNERS } from './operator-owner.ts'
import { MEMORY_OWNERS, memoryOwnerBackfill } from './operator-memory.ts'
import { ownerBackfill } from './operator-owner-move.ts'
import { attachmentRows } from '@yaks/blob/attachment'
import { link } from '@yaks/edge'
import { ORACLES } from './oracle-move.ts'
import { inputOf } from '@yaks/session/intake'
import { standingBrief } from './operator-brief.ts'
import { activitySource, missing } from './operator-activity.ts'

let [space, ada, bea] = Array.from({ length: 3 }, () => crypto.randomUUID())
let id = () => crypto.randomUUID()
let store = operatorMemory()
let write = (bundles: Bundle[]) => store.g.apply(bundles, { trusted: true })
// Whose each entity is kept as: a person, `nobody` for an owner with none,
// or nothing.
let owners = async (...eids: string[]) =>
  (await store.g.get(eids, ['owner'])).map((b) =>
    b.owner ? (b.owner as { person?: string }).person ?? 'nobody' : undefined
  )
let legacyOwners = {
  get: (mark: string) =>
    mark == MEMORY_OWNERS || mark == SUMMARIES ? 'done' : undefined,
}
// What each person reads by the kept owners, beside what the paths admit. An
// item a session took in is left out: only its kept owner says whose it is, as
// no path leads from the item to the input that names it.
let agree = async (g = store.g) => {
  let taken = new Set(
    (await g.read('.intake')).map((b) => (b.intake as { item: string }).item),
  )
  for (let person of [ada, bea, id()]) {
    for (let member of [true, false]) {
      let read = async (paths: boolean) =>
        (await seenBy(
          paths ? { g, marks: legacyOwners } : { g },
          { person, member },
        ).read('.entity&.fields=entity.eid')).map((b) => b.entity.eid)
          .filter((eid) => !taken.has(eid)).sort()
      equal(await read(false), await read(true))
    }
  }
}
let session = (person: string, eid = id()): Bundle => ({
  entity: { eid },
  session: {},
  operator_session: { space, person },
})

let root = id(), helper = id(), said = id(), aside = id()
await write([
  session(ada, root),
  { entity: { eid: helper }, session: {}, spawned: { parent: root } },
  { entity: { eid: said }, entry: { session: root }, content: { body: 'hi' } },
  {
    entity: { eid: aside },
    entry: { session: helper },
    content: { body: 'so' },
  },
])

test('what hangs on a conversation is its person’s from the commit that makes it', async () => {
  let request = id(), files = id(), shared = id()
  await write([
    { entity: { eid: request }, operator_request: { person: ada, space } },
    {
      entity: { eid: files },
      entry: { session: helper },
      operator_files: { request, files: [] },
    },
    { entity: { eid: shared }, memory: {}, doc: { title: 'nobody’s' } },
  ])
  equal(await owners(root, helper, said, aside, request, files, shared), [
    ada,
    ada,
    ada,
    ada,
    ada,
    ada,
    undefined,
  ])
  await agree()
})

test('what nobody owns is a member’s to read, and nobody else’s', async () => {
  let shared = id()
  await write([{ entity: { eid: shared }, memory: {}, doc: { title: 'n' } }])
  let reads = async (member: boolean, paths: boolean) =>
    (await seenBy(
      paths ? { g: store.g, marks: legacyOwners } : store,
      { person: ada, member },
    ).get([root, said, shared])).length
  equal(
    await Promise.all(
      [true, false].flatMap((m) => [reads(m, false), reads(m, true)]),
    ),
    [3, 3, 2, 2],
  )
})

test('the store keeps the recipient of an escalation as its owner', async () => {
  let copy = id(), work = id()
  await write([
    {
      entity: { eid: copy },
      operator_escalation: { raised: id(), from: root },
    },
    { entity: { eid: copy }, filed: { assignee: ada, project: space } },
    {
      entity: { eid: work },
      task: {},
      filed: { assignee: ada, project: space },
    },
  ])
  equal(await owners(copy, work), [ada, undefined])
  await write([{ entity: { eid: copy }, filed: { assignee: bea } }])
  equal(await owners(copy), [bea])
  await agree()
})

test('older decisions use their assignment when they have no stored owner', async () => {
  using disk = durable()
  let kept = storage(disk, operatorVocab)
  kept.install()
  let g = graph({ vocab: operatorVocab, storage: kept })
  let copy = id(), ask = id(), unassigned = id(), work = id()
  await g.apply([
    {
      entity: { eid: copy },
      operator_escalation: { raised: id(), from: root },
      filed: { assignee: ada },
    },
    {
      entity: { eid: ask },
      approval_ask: { approval: id() },
      filed: { assignee: bea },
    },
    {
      entity: { eid: unassigned },
      operator_escalation: { raised: id(), from: root },
    },
    { entity: { eid: work }, task: {}, filed: { assignee: ada } },
  ], { trusted: true })
  let ids = [copy, ask, unassigned, work]
  for (let source of [{ g }, { g, marks: legacyOwners }]) {
    for (let [person, own] of [[ada, copy], [bea, ask]]) {
      for (let member of [true, false]) {
        let rows = await seenBy(source, { person, member }).get(ids)
        equal(
          rows.map((b) => b.entity.eid).sort(),
          (member ? [own, work] : [own]).sort(),
        )
      }
    }
  }
})

test('an item a person’s words came in is theirs once their session takes it', async () => {
  let letter = id(), text = id()
  let item = (eid: string) => ({
    entity: { eid },
    mail: { from: 'ada@example.com' },
    doc: { title: 'Hi', body: 'hi' },
  })
  let taking = (eid: string) => ({
    entity: { eid: inputOf(eid) },
    entry: { session: root },
    intake: { item: eid },
    content: { body: 'hi' },
  })
  await write([item(letter)])
  equal(await owners(letter), [undefined])
  await write([taking(letter)])
  await write([item(text), taking(text)])
  equal(await owners(letter, text), [ada, ada])
  // An id that derives no input naming it is nobody’s.
  let named = id()
  await write([item(named), {
    ...taking(named),
    intake: { item: letter },
  }])
  equal(await owners(named), [undefined])
})

test('a call is also the person’s whose conversation made it', async () => {
  let call = id()
  await store.g.apply(
    signed([{ entity: { eid: call }, call: { name: 'graph_query' } }], {
      by: ada,
      via: root,
    }),
    { trusted: true },
  )
  equal(await owners(call), [ada])
  await agree()
})

test('what a call that failed or was cut off is answered is its caller’s alone', async () => {
  let ran = (verb: string, run: Tool['run']): Tool => ({
    noun: 'probe',
    verb,
    description: verb,
    inputSchema: { type: 'object', properties: {} },
    run,
  })
  let r = runner(store.g, {
    tools: [
      ran('break', () => {
        throw new Error('no')
      }),
      ran('cut', () => {
        throw new Interrupted('the connection closed', 'transport')
      }),
      ran('wait', () => []),
    ],
    report: () => {},
  })
  await r.ensure()
  let calls = ['break', 'cut', 'wait'].map((verb) => ({
    entity: { eid: id() },
    call: { to: toolEid(`probe_${verb}`), args: {} },
    $actor: { by: space, via: root },
  }))
  await r.call(calls[0])
  await r.call(calls[1])
  await write([calls[2]])
  await r.interruptCall(calls[2].entity.eid, 'the session restarted')
  for (let { entity: { eid } } of calls) {
    // Read by their own ids: a query through the call would miss them for
    // whoever cannot see the call, though the rows themselves were open.
    let kept = (await store.g.read(
      line`(.output.source=${eid}|.result.call=${eid})&.fields=entity.eid`,
    )).map((b) => b.entity.eid)
    let reads = async (person: string) =>
      (await seenBy(store, { person, member: true }).get(kept)).length
    equal([kept.length, await reads(ada), await reads(bea)], [2, 2, 0])
  }
})

test('a conversation carried on by another person takes what hangs on it along', async () => {
  let s = id(), h = id(), e = id(), he = id()
  await write([
    session(ada, s),
    { entity: { eid: h }, session: {}, spawned: { parent: s } },
    { entity: { eid: e }, entry: { session: s } },
    { entity: { eid: he }, entry: { session: h } },
  ])
  await write([{ entity: { eid: s }, operator_session: { person: bea } }])
  equal(await owners(s, h, e, he), [bea, bea, bea, bea])
  await agree()
})

test('a helper given another parent, and one named by two people, follow', async () => {
  let h = id(), e = id(), other = id()
  await write([
    session(bea, other),
    { entity: { eid: h }, session: {}, spawned: { parent: root } },
    { entity: { eid: e }, entry: { session: h } },
  ])
  await write([{ entity: { eid: h }, spawned: { parent: other } }])
  equal(await owners(h, e), [bea, bea])
  await write([{
    entity: { eid: h },
    operator_session: { space, person: ada },
  }])
  equal(await owners(h, e), ['nobody', 'nobody'])
  await agree()
})

test('what hung on a deleted conversation is nobody’s, as its paths say', async () => {
  let s = id(), e = id()
  await write([session(ada, s), { entity: { eid: e }, entry: { session: s } }])
  await write([{ entity: { eid: s }, $delete: true }])
  equal(await owners(e), [undefined])
  await agree()
})

test('a snapshot kept for a public reader is nobody’s to read', async () => {
  let e = id()
  await write([{
    entity: { eid: e },
    context_output: { source: said, reader: 'public:' + id(), body: '1' },
  }])
  equal(await owners(e), ['nobody'])
  await agree()
})

test('an owner written by anyone but the rule is put back', async () => {
  await store.g.apply([{ entity: { eid: said }, owner: { person: bea } }], {
    trusted: true,
  })
  equal(await owners(said), [ada])
})

test('a store kept before its owners is read by the paths until its pass is done', async () => {
  let kept = new Map<string, string>()
  let marks = {
    get: (k: string) => kept.get(k),
    set: (k: string, v: string) => void kept.set(k, v),
  }
  let old = operatorMemory()
  // Rows as a store held them before the rule: no owner written.
  let e = id()
  await old.g.apply([
    session(ada, root),
    { entity: { eid: e }, entry: { session: root } },
  ], { trusted: true })
  await old.g.apply([{ entity: { eid: e }, owner: null }, {
    entity: { eid: root },
    owner: null,
  }], { trusted: true, stamp: false })
  let hidden = async () =>
    (await seenBy({ g: old.g, marks }, { person: bea, member: true }).read(
      '.entry',
    )).length
  // Unwritten owners are no reason to show bea ada's words.
  equal(await hidden(), 0)
  while (await ownerBackfill({ g: old.g, marks })) { /* the next batch */ }
  equal(kept.get(OWNERS), 'done')
  equal(await hidden(), 0)
  await agree(old.g)
})

test('a person reads every session of the Operator’s store under workerd’s SQLite', async () => {
  let at = await operatorStore(durable())
  await at.g.apply([
    session(ada, root),
    session(bea, helper),
    { entity: { eid: said }, entry: { session: root }, content: { body: 'a' } },
    {
      entity: { eid: aside },
      entry: { session: helper },
      content: { body: 'b' },
    },
  ], { trusted: true })
  for (let q of [line`.session`, line`.entity`]) {
    let read = await seenBy(at, { person: ada, member: true }).read(
      line`${sub(q)}&.fields=entity.eid`,
    )
    equal(read.some((b) => b.entity.eid == root), true)
    equal(read.some((b) => b.entity.eid == helper), false)
  }
  equal(
    (await seenBy(at, { person: ada, member: true }).read('.session')).length,
    1,
  )
})

let briefStore = await operatorStore(
  durable(snapshot(labelStored(operatorVocab))),
)
for (let mark of [OWNERS, ORACLES, MEMORY_OWNERS, SUMMARIES]) {
  briefStore.marks!.set(mark, 'done')
}
let conversation = id(), pending = id(), idle = id(), hidden = id()
await briefStore.g.apply([
  {
    ...session(ada, conversation),
    operator_session: { space, person: ada, conversation: true },
  },
  {
    entity: { eid: pending },
    session: {},
    spawned: { parent: conversation },
    dispatch: { state: 'active' },
    doc: { title: 'Pending helper' },
  },
  {
    entity: { eid: id() },
    entry: { session: pending, seq: 1 },
    content: { body: 'Help with the request' },
  },
  {
    entity: { eid: idle },
    session: {},
    spawned: { parent: conversation },
    doc: { title: 'Idle helper' },
  },
  {
    ...session(bea, hidden),
    spawned: { parent: conversation },
    dispatch: { state: 'active' },
    doc: { title: 'Hidden helper' },
  },
  {
    entity: { eid: id() },
    entry: { session: hidden, seq: 1 },
    content: { body: 'Other person’s request' },
  },
  { entity: { eid: id() }, goal: {}, doc: { title: 'Standing goal' } },
], { trusted: true })

test('the standing brief reads pending helpers through Operator visibility under workerd’s SQLite', async () => {
  let g = seenBy(briefStore, { person: ada, member: true })
  let text = await standingBrief(g, {
    person: ada,
    session: conversation,
  })
  equal(text.includes('Pending helper'), true)
  equal(text.includes('Idle helper'), false)
  equal(text.includes('Hidden helper'), false)
})

// The union of every reference column, flattened into the statement, gave each
// column its own copy of the person's visibility, past the operations workerd
// prepares (bug a20e1d96).
test('a person’s backlinks across every reference column fit workerd’s statement', async () => {
  let page = sub(
    line`.order=-created.at&.limit=20&.fields=doc.title,created.at`,
  )
  for (let member of [true, false]) {
    let g = seenBy(briefStore, { person: ada, member })
    for (
      let q of [
        line`.refs=${conversation}`,
        line`(.refs=${conversation}|.refs=${pending})`,
      ]
    ) {
      for (let rest of [page, sub(line`.limit=20`)]) {
        let eids = (await g.read(line`${sub(q)}&${rest}`))
          .map((b) => b.entity.eid)
        equal([pending, idle, hidden].map((eid) => eids.includes(eid)), [
          true,
          true,
          false,
        ])
      }
    }
  }
})

test('the standing brief says replies that said something, linking only one it cut, and activity_read opens each by any id', async () => {
  let at = await operatorStore(durable())
  let s = id(), said = id(), blank = id(), quiet = id(), theirs = id()
  let long = id()
  let line = (eid: string, seq: number, body: string) => ({
    entity: { eid },
    entry: { session: s, seq },
    content: { body },
    output: {},
  })
  await at.g.apply([
    session(ada, s),
    line(said, 1, 'Booked the hall'),
    line(blank, 2, ''),
    line(quiet, 3, '(listening)'),
    line(long, 4, 'Set out the chairs. '.repeat(20)),
    session(bea, theirs),
  ], { trusted: true })
  let g = seenBy(at, { person: ada, member: true })
  let text = await standingBrief(g, { person: ada, session: s }, at.g)
  equal(
    [said, blank, quiet, long].map((eid) => text.includes(short(eid))),
    [false, false, false, true],
  )
  equal(text.includes('- Booked the hall'), true)
  let missed: string[] = []
  let tool = activitySource(g, async (eid) => {
    missed.push(await missing(at.g, eid))
  })
  let opens = async (id: string) =>
    String(await tool.run({ id }, {} as never)).includes('Booked the hall')
  let link = text.match(/\[Source\]\((#[^)]+)\)/)![1]
  equal(
    String(await tool.run({ id: link }, {} as never)).includes('the chairs'),
    true,
  )
  let handle = short(said)
  for (let name of [said, '#' + said, handle, handle.slice(1)]) {
    equal(await opens(name), true, name)
  }
  await at.g.apply([{ entity: { eid: said }, $delete: true }], {
    trusted: true,
  })
  for (let name of [said, theirs, id()]) equal(await opens(name), false)
  equal(missed, ['deleted', 'hidden', 'absent'])
})

test('legacy memories with a saving conversation become private and untraceable ones stay shared', async () => {
  let at = await operatorStore(durable())
  let root = id(), fork = id(), kept = id(), shared = id(), unsupported = id()
  await at.g.apply([
    session(ada, root),
    { entity: { eid: fork }, session: {}, spawned: { parent: root } },
    {
      entity: { eid: kept },
      doc: { body: 'private words' },
      memory: { via: fork },
    },
    {
      entity: { eid: shared },
      doc: { body: 'shared words' },
      memory: { via: root },
      operator_memory: {},
    },
    {
      entity: { eid: unsupported },
      doc: { body: 'unknown source' },
      memory: {},
    },
  ], { trusted: true })
  at.marks!.del(MEMORY_OWNERS)
  let reads = async (person: string) =>
    (await seenBy(at, { person, member: true }).read(
      '.memory&.fields=entity.eid',
    ))
      .map((b) => b.entity.eid).sort()
  equal(await reads(bea), [shared])
  equal(await memoryOwnerBackfill(at), false)
  equal(await reads(bea), [shared, unsupported].sort())
  equal(await reads(ada), [kept, shared, unsupported].sort())
  let [row] = await at.g.get([kept])
  equal(row.doc, { body: 'private words' })
  equal(row.owner, { person: ada })
  at.marks!.del(MEMORY_OWNERS)
  equal(await memoryOwnerBackfill(at), false)
  equal(await at.g.get([kept]), [row])
})

// One file beside `message`, and the attachment's eid.
let file = (message: string): [string, Bundle[]] => {
  let rows = attachmentRows(message, [{
    name: 'private.pdf',
    media_type: 'application/pdf',
    address: 'a'.repeat(64),
  }])
  return [rows[1].entity.eid, rows]
}

test('an attachment is its message’s owner’s, and an answer its request’s, and both follow it', async () => {
  let s = id(), h = id(), request = id(), e = id(), letter = id()
  let call = id(), task = id(), answer = id()
  let on = [s, request, e, letter, call, task].map(file)
  let files = on.map(([eid]) => eid)
  await write([
    session(ada, s),
    { entity: { eid: h }, session: {}, spawned: { parent: s } },
    { entity: { eid: request }, operator_request: { person: ada, space } },
    { entity: { eid: e }, entry: { session: h } },
    { entity: { eid: letter }, doc: { title: 'Hi' } },
    { entity: { eid: call }, entry: { session: s }, call: { name: 'image' } },
    { entity: { eid: task }, task: {}, doc: { title: 'shared' } },
    { entity: { eid: answer }, operator_answer: { request, text: 'done' } },
    ...on.flatMap(([, rows]) => rows),
  ])
  equal(await owners(...files, answer), [
    ada,
    ada,
    ada,
    undefined,
    ada,
    undefined,
    ada,
  ])
  // The letter's words are taken after its file was kept.
  await write([{
    entity: { eid: inputOf(letter) },
    entry: { session: h },
    intake: { item: letter },
  }])
  equal(await owners(files[3]), [ada])
  await write([
    { entity: { eid: s }, operator_session: { person: bea } },
    { entity: { eid: request }, operator_request: { person: bea } },
  ])
  equal(await owners(...files, answer), [
    bea,
    bea,
    bea,
    bea,
    bea,
    undefined,
    bea,
  ])
  let seen = async (person: string, member: boolean) =>
    (await seenBy(store, { person, member }).get([...files, answer])).length
  equal(
    [await seen(ada, true), await seen(bea, true), await seen(bea, false)],
    // The shared task's file is every member's.
    [1, 7, 6],
  )
})

test('a file whose message is deleted, or that names none, is nobody’s to read', async () => {
  let request = id(), bare = id(), [eid, rows] = file(request)
  await write([
    { entity: { eid: request }, operator_request: { person: ada, space } },
    ...rows,
    { entity: { eid: bare }, attachment: { name: 'x' } },
  ])
  equal(await owners(eid, bare), [ada, 'nobody'])
  await write([{ entity: { eid: request }, $delete: true }])
  equal(await owners(eid), ['nobody'])
})

test('a store whose owners were done before attachments had them is given theirs by the second pass', async () => {
  using disk = durable()
  let at = await operatorStore(disk)
  let s = id(), request = id(), task = id(), answer = id(), loose = id()
  let listed = id()
  let [sent, sentRows] = file(request), [shared, sharedRows] = file(task)
  await at.g.apply([
    session(ada, s),
    { entity: { eid: request }, operator_request: { person: ada, space } },
    { entity: { eid: task }, task: {}, doc: { title: 'shared' } },
    { entity: { eid: answer }, operator_answer: { request, text: 'done' } },
    ...sentRows,
    ...sharedRows,
    // As the attachment pass kept a file only a conversation listed.
    { entity: { eid: listed }, attachment: { name: 'old.pdf' } },
    link(s, 'contains', listed),
    { entity: { eid: loose }, attachment: { name: 'untraceable.pdf' } },
  ], { trusted: true })
  let hung = [sent, shared, answer, listed, loose]
  // No owner written, then the first pass alone: where a kept store stands.
  let sql = driver(disk)
  unit(sql, () => {
    let held = [s, request, task, ...hung]
    sql.query({ t: 'delete', from: 'owner' })
    reclassify(sql, held)
    at.marks!.del(OWNERS)
    at.marks!.del(HUNG_OWNERS)
  })
  equal(await ownerBackfill(at), true)
  equal(at.marks!.get(OWNERS), 'done')
  let kept = async () =>
    (await at.g.get(hung, ['owner'])).map((b) =>
      b.owner ? (b.owner as { person?: string }).person ?? 'nobody' : undefined
    )
  let seen = async (person: string, member: boolean) => {
    let rows = await seenBy(at, { person, member }).get(hung)
    return hung.map((e) => rows.some((b) => b.entity.eid == e))
  }
  equal(await kept(), hung.map(() => undefined))
  let none = hung.map(() => false)
  equal(await ownerBackfill(at), false)
  equal(at.marks!.get(HUNG_OWNERS), 'done')
  equal(await kept(), [ada, undefined, ada, ada, 'nobody'])
  equal(await seen(bea, true), [false, true, false, false, false])
  equal(await seen(bea, false), none)
  equal(await seen(ada, true), [true, true, true, true, false])
  let rows = await at.g.get(hung)
  equal(rows[3].attachment, { name: 'old.pdf', message: s })
  // Run again, it writes nothing.
  let total = () =>
    sql.query(select({ cols: [col('entity')], from: table('owner') })).length
  let count = total()
  at.marks!.del(HUNG_OWNERS)
  equal(await ownerBackfill(at), false)
  equal(await at.g.get(hung), rows)
  equal(total(), count)
})

// Last: the paths a store is read by while its owners are still being written
// name the investigator too, so they would not agree on this helper.
test("an odd request's helper is owned by whom it reports to", async () => {
  let [looked, told] = [id(), id()]
  await write([
    {
      entity: { eid: looked },
      session: {},
      spawned: { parent: root },
      works_for: { person: id() },
      investigation_share: {},
    },
    { entity: { eid: told }, entry: { session: looked } },
  ])
  equal(await owners(looked, told), [ada, ada])
})
