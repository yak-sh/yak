// What the Operator store's door does at the kernel's word, and refuses a
// browser whatever it names.
import { equal, ok, test, throws } from '@yaks/testing'
import {
  keepSaid,
  keepTold,
  keptOf,
  personSaid,
  saidFrom,
  saidSession,
} from '@yaks/connector/person-said'
import { requestAsk } from '@yaks/selling/support-contract'
import { state } from '../durable-object/testing.ts'
import { operatorMemory } from './testing.ts'
import { type Asker, operatorApi } from './operator-api.ts'
import { worked } from './app-working.ts'
import { line } from '@yaks/query'
import { taskDetailQuery, taskPageQuery } from './operator-tasks.ts'
import { conversationRead, historyIn, sentIn } from './operator-host.ts'
import { handOver } from './operator-handover.ts'
import { outdated } from './operator-outdated.ts'
import { working } from './operator-work.ts'
import { calledOf, operatorCalling } from './operator-calling.ts'
import { historyOf, operatorHistory } from './operator-history.ts'
import { operatorJoin } from './operator-join.ts'
import { opensOf, operatorOpen, operatorSettle } from './operator-open.ts'
import { operatorReading, readingOf } from './operator-reading.ts'
import { operatorRemove } from './operator-removing.ts'
import { confirmedOf, contactConfirm } from './operator-consent.ts'
import { foundOf, operatorSearch } from './operator-search.ts'
import { refuse } from '@yaks/tools/arguments'
import { operatorSend, type Sending } from './operator-send.ts'
import { copiedOf, operatorSkillCopy } from './operator-skill-copy.ts'
import type { TaskDetail } from '@yaks/task/page'
import { taskItem } from '@yaks/task/rows'
import type { Bundle } from '@yaks/graph'

let id = () => crypto.randomUUID()
let space = id(), ada = id()
let store = operatorMemory()
let door = operatorApi(store, state(), {
  seat: () => Promise.resolve('owner'),
})
let held = { person: ada, space, role: 'owner' as const }
let browser: Asker = { person: ada, space }
let kernel: Asker = {
  ...browser,
  kept: true,
  send: (s) => sentIn(store, held, { store: 'ada' }, s, () => undefined),
  said: (s) =>
    s.told
      ? keepTold(store.g, space, saidFrom(ada, s))
      : keepSaid(store.g, saidFrom(ada, s)),
  call: (c) => Promise.resolve({ ran: c.to }),
  history: (asked) => historyIn(store, held, asked),
}

let post = (who: Asker, path: string, body: unknown, admin = false) =>
  door.answer(
    new Request('https://builder/api' + path, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    who,
    admin,
  )
let answered = async (r: Response | Promise<Response>) => {
  let got = await r
  let said = await got.json()
  if (!got.ok) throw new Error(`${got.status} ${JSON.stringify(said)}`)
  return said as Bundle[]
}
let apply = (rows: Bundle[], who = kernel) =>
  answered(post(who, '/apply', rows))
let query = (q: string, who = kernel) => answered(post(who, '/query', { q }))
let refused = async (rows: Bundle[], who = browser) =>
  (await post(who, '/apply', rows)).status

let chat = (say: string, more: Partial<Sending> = {}): Sending => ({
  id: id(),
  say,
  request: { channel: 'chat' },
  ...more,
})

test('words sent with a file are taken in once, and never from a browser', async () => {
  let file = (address: string) => ({
    files: [{ name: 'a.txt', media_type: 'text/plain', address, size: 3 }],
  })
  let sent = chat('Read this.', file('a'.repeat(64)))
  let forged = chat('Read this.', file('b'.repeat(64)))
  for (let _ of [1, 2]) {
    equal((await apply(operatorSend(ada, sent)))[0].entity.eid, sent.id)
  }
  equal(await refused(operatorSend(ada, forged)), 403)
  let kept = await store.g.read(line`.attachment&*`)
  equal(
    kept.map((b) => (b.attachment as { artifact: string }).artifact),
    ['a'.repeat(64)],
  )
  let theirs = { id: id(), text: 'Not theirs' }
  equal(
    await refused(
      operatorSend(ada, chat('Hi', { replyTo: theirs })),
      kernel,
    ),
    403,
  )
})

let opened = id()
await apply(operatorSend(ada, chat('Sort the tables.', { id: opened })))

test('a conversation is read by whose it is, or by the admin asking for everyone’s', async () => {
  let asking = (person: string, admin: boolean): Asker => {
    let reader = {
      person,
      space,
      role: 'owner' as const,
      administrative: admin,
    }
    return {
      person,
      space,
      conversation: (asked) =>
        conversationRead(
          { store, named: () => Promise.resolve('Ada') },
          reader,
          asked,
        ),
    }
  }
  let read = async (who: Asker, everyone = false) =>
    readingOf(
      await query(
        operatorReading({ open: opened, everyone, page: true, space }),
        who,
      ),
    )?.begun
  equal(await read(asking(ada, false)), opened)
  let admin = asking(id(), true)
  equal(await read(admin), undefined)
  equal(await read(admin, true), opened)
})

test('a person reads their own work, and is told what is missing', async () => {
  let asked = operatorHistory({ space, task: opened })
  ok(
    JSON.stringify(historyOf(await query(asked))).includes('Sort the tables.'),
  )
  equal(await query(asked, browser), [])
  let gone = id()
  let { missing } = await historyIn(store, held, { task: gone })
  ok(missing?.summary.includes(gone))
})

test('a tool is called for the kernel, and never for a browser', async () => {
  let call = operatorCalling({
    id: id(),
    to: 'task_new',
    args: { title: 'Paint the barn' },
  })
  equal(calledOf(await apply(call)), { ran: 'task_new' })
  equal(await refused(call), 403)
})

test('a tool or argument it lacks is refused in words that tell older code apart', async () => {
  let reader = { person: ada, member: true }
  let no = (name: string, args: Record<string, unknown>) =>
    working(store, reader, name, args).then(
      () => '',
      (e) => (e as Error).message,
    )
  let taken = { task: 'T-1', chat: 'T-2' }
  let argument = await no('session_spawn', { task: 'T-1', chta: 'T-2' })
  equal(outdated('session_spawn', taken, argument), true)
  equal(
    outdated('session_spawn', taken, await no('no_such_tool', {})),
    true,
  )
})

test('a support request is filed once, settled and its lines removed, by the kernel alone', async () => {
  let ask = requestAsk(ada, {
    id: 'r1',
    space: 'Club',
    name: 'Bo',
    replyTo: '',
    words: 'Update the hours.',
  })
  let eid = ask.entity.eid
  for (let _ of [0, 1]) await apply([ask])
  let open = async () => opensOf(await query(operatorOpen(space)))
  equal(
    (await open()).map((w) => [w.eid, w.kind, w.approvers]),
    [[eid, 'decision', [ada]]],
  )
  let settle = (...ids: string[]) => operatorSettle({ ids, reason: 'Done.' })
  equal(await refused(settle(id()), kernel), 403)
  equal(await refused(settle(eid)), 403)
  equal(await refused(operatorRemove([opened])), 403)
  equal(opensOf(await apply(settle(eid))).map((w) => w.eid), [eid])
  equal(await open(), [])
  let entry = id()
  await apply(operatorSend(ada, chat('I moved.', { id: entry })))
  await apply(operatorRemove([entry]))
  equal((await store.g.read(line`.entity.eid=${entry}`)).length, 0)
  equal(await refused(operatorRemove([id()]), kernel), 403)
})

test('a shared skill is kept as one copy, which its next version replaces and another offer may not', async () => {
  let copy = {
    title: 'tidy',
    description: 'Use to tidy.',
    body: 'Sweep.',
    skill: { invoke: 'both' },
    of: id(),
    version: 1,
  }
  let keep = async (more: Partial<typeof copy> = {}) =>
    copiedOf(await apply(operatorSkillCopy(id(), { ...copy, ...more })))
  let first = await keep()
  equal(first.was, null)
  let next = await keep({ body: 'Sweep and mop.', version: 2 })
  equal([next.eid, next.was?.body], [first.eid, 'Sweep.'])
  await throws(
    () => keep({ of: id() }),
    'already keeps a skill called tidy',
  )
})

test('words a person said elsewhere are kept once, and never from a browser', async () => {
  let said = {
    agent: 'ChatGPT',
    conversation: 'c1',
    words: 'I moved to Allegan.',
  }
  let row = personSaid(space, said)
  let first = keptOf(await apply([row]))
  let again = keptOf(await apply([row]))
  equal([first.fresh, again], [true, { ...first, fresh: false }])
  equal(await refused([personSaid(space, { ...said, words: 'Forged.' })]), 403)
  let kept = await store.g.read(line`.entry&.channel.name=connector&*`)
  equal(
    kept.map((b) => [
      (b.content as { body: string }).body,
      (b.created as { by: string }).by,
    ]),
    [[said.words, ada]],
  )
})

test('a told entry belongs to the person, not the Operator or another conversation', async () => {
  let words = { agent: 'ChatGPT', conversation: 'told', words: 'Delivered.' }
  let row = personSaid(space, words, true)
  let { entry } = keptOf(await apply([row]))
  equal(await refused([row]), 403)
  let session = saidSession({ person: ada, ...words })
  let [told] = await query(`.entry.session=${session}&*`, browser)
  equal(told.entity.eid, entry)
  equal((told.created as { by: string }).by, space)
  equal(told.request, undefined)
  equal(
    await query(`.entry.session=${session}&*`, { ...browser, person: id() }),
    [],
  )
  equal(
    await query(
      `.entry.session=${
        saidSession({ person: ada, ...words, conversation: 'other' })
      }&*`,
      browser,
    ),
    [],
  )
})

test('what a person said before signing in becomes theirs, by the kernel alone', async () => {
  let was = id(), asked = id()
  await store.g.apply([{
    entity: { eid: asked },
    operator_request: { space, person: was, channel: 'chat' },
    doc: { body: 'Plan the picnic' },
  }], { trusted: true })
  let whose = async () => {
    let [row] = await store.g.get([asked])
    return (row.operator_request as { person: string }).person
  }
  equal(
    await refused([operatorJoin(space, { act: 'handover', from: was })]),
    403,
  )
  equal(await whose(), was)
  for (let _ of [1, 2]) {
    await handOver(store, space, was, ada)
    equal(await whose(), ada)
  }
})

test('the Tasks page reads as its kernel asks and adds by one replayable task_new', async () => {
  let reader: Asker = { ...browser, taskSeat: 'viewer' }
  let add = operatorCalling({
    id: id(),
    to: 'task_new',
    args: { title: 'Sort the scores' },
  })
  equal(await refused(add, browser), 403)
  equal(
    await refused([...add, { entity: { eid: id() }, task: {} }], reader),
    403,
  )
  let [first, again] = await Promise.all([
    apply(add, reader),
    apply(add, reader),
  ])
  equal(first, again)
  let { task, request } = calledOf(first) as { task: string; request: string }
  let [filed, arrived] = await store.g.get([task, request], [
    'task',
    'operator_arrival',
    'doc',
  ])
  ok(filed.task)
  equal((arrived.operator_arrival as { about: string }).about, task)
  equal((arrived.doc as { body: string }).body, 'Sort the scores')
  let ask = async (q: string) =>
    await (await post(reader, '/query', { q })).json()
  let { rows } = await ask(taskPageQuery(ada)) as { rows: Bundle[] }
  equal(rows.filter((b) => b.entity.eid == task).length, 1)
  let detail = await ask(taskDetailQuery(task)) as TaskDetail
  equal([detail.row.entity.eid, detail.conversation?.request], [task, request])
  equal(await ask(taskDetailQuery(id())), null)
  // A page on newer code may ask other lists or components of an older store.
  let newer = await ask('.task&?doc; .task&.count') as { rows: Bundle[] }
  ok(newer.rows.some((b) => b.entity.eid == task))
  let opened = await ask(`.entity.eid=${task}&.fields=task,doc`) as TaskDetail
  equal(opened.row.entity.eid, task)
})

test('a task on the Tasks page shows the request behind it, the agent on it and what it released', async () => {
  let app = id()
  let talk = { agent: 'ChatGPT', conversation: 'c2' }
  let change = (more = {}) =>
    worked(store.g, { person: ada, by: ada }, 'app_work_changed', {
      talk,
      app,
      change: { target: app, did: 'app_files', ...more },
      words: 'Can it have a map?',
    }, Date.now()) as Promise<{ task: string }>
  let { task } = await change()
  let reader: Asker = { person: id(), space, taskSeat: 'viewer' }
  let listed = async () =>
    (await (await post(reader, '/query', { q: taskPageQuery(reader.person) }))
      .json() as { rows: Bundle[] }).rows.find((b) => b.entity.eid == task)
  let detail = async () =>
    (await (await post(reader, '/query', { q: taskDetailQuery(task) }))
      .json()) as TaskDetail
  let going = await detail()
  equal(taskItem(going.row, ada)?.title, 'Unnamed work by ChatGPT')
  equal(going.requests, ['Can it have a map?'])
  equal(going.agents!.map((a) => [a.agent, a.now]), [['ChatGPT', true]])
  // The page lists work once it has a name, under the app it changes.
  equal(await listed(), undefined)
  await store.g.apply([{ entity: { eid: task }, doc: { title: 'A map' } }], {
    trusted: true,
  })
  equal(
    ((await listed())?.session_change as { target: string }).target,
    app,
  )
  await change({
    did: 'app_deploy',
    release: { commit: 'b'.repeat(40), message: 'Add a map' },
  })
  let done = await detail()
  equal(done.releases, ['Add a map'])
  equal(done.agents!.map((a) => a.now), [false])
})

test('a contact card’s refusal is answered on the card', async () => {
  let form = contactConfirm({
    contact: id(),
    number: '+12695550142',
    agreed: false,
    code: '',
  })
  let card = {
    ...browser,
    confirm: () => Promise.reject(refuse('arguments', 'Tick the box.')),
  }
  equal(confirmedOf(await apply([form], card)), { refused: 'Tick the box.' })
})

test('a contact card’s form asks for its contact’s confirmation', async () => {
  let said = {
    contact: id(),
    number: '+12695550142',
    agreed: true,
    code: '123456',
  }
  let asked: unknown[] = []
  let card = {
    ...browser,
    confirm: (c: unknown) => (
      asked.push(c), Promise.resolve({ confirmed: said.number })
    ),
  }
  let answer = await apply([contactConfirm(said)], card)
  equal(asked, [said])
  equal(confirmedOf(answer), { confirmed: said.number })
})

test('a search is answered for the asker’s own space alone', async () => {
  let asker = {
    ...browser,
    search: () => Promise.resolve([{ title: 'Print', href: '/t' }]),
  } as unknown as Asker
  let found = async (at: string) =>
    foundOf(await query(operatorSearch({ space: at, q: 'print' }), asker))
      .map((d) => d.title)
  equal([await found(space), await found(id())], [['Print'], []])
})
