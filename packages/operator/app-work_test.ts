// Agents changing one app, as its space's Operator store keeps them.
import {
  changed,
  LEASE,
  standing,
  taken,
  workingOn,
} from '@yaks/session/changes'
import { type AppWorking, worked, workerOf } from './app-working.ts'
import type { Talk } from '@yaks/connector/person-said'
import { working } from './operator-work.ts'
import { seenBy } from './operator-access.ts'
import { readyTasks } from './operator-tasks.ts'
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { operatorMemory } from './testing.ts'

let NOW = Date.parse('2026-12-24T12:00:00Z')

let opened = async () => {
  let { g, ...store } = operatorMemory()
  let [space, ada, bea, app] = Array.from({ length: 4 }, () => mint())
  await g.apply([
    { entity: { eid: space } },
    ...[ada, bea].map((eid) => ({ entity: { eid }, person: {} })),
  ], { trusted: true })
  let talk = (agent: string): Talk => ({
    agent,
    conversation: `${agent} chat`,
  })
  let worker = (person: string, agent: string) =>
    workerOf({ person, by: person }, talk(agent))
  return {
    g,
    store: { g, ...store },
    app,
    ada,
    bea,
    gpt: worker(ada, 'ChatGPT'),
    claude: worker(bea, 'Claude'),
    // The person's request, as the kernel passes it on from their assistant.
    ask: (task: string, words: string) =>
      working(
        { g, ...store },
        { person: ada, member: true },
        'task_update',
        { task, request: words },
        { agent: 'ChatGPT', conversation: 'ChatGPT chat' },
      ),
    list: (now: number) =>
      worked(
        g,
        { person: bea, by: bea },
        'app_work_list',
        { talk: talk('Claude'), app },
        now,
      ) as Promise<AppWorking[]>,
  }
}

let status = async (o: Awaited<ReturnType<typeof opened>>, task: string) =>
  ((await o.g.read(line`.entity.eid=${task}&.task&*`))[0]?.task as {
    status?: string
  })?.status

test('a first change makes one bare task, and naming it and citing the request ends the asking', async () => {
  let o = await opened()
  let one = await changed(o.g, o.gpt, { target: o.app, did: 'app_files' }, NOW)
  equal(one.asks, ['name', 'words'])
  let again = await changed(
    o.g,
    o.gpt,
    { target: o.app, did: 'app_files' },
    NOW,
  )
  equal(again.task, one.task)
  await o.g.apply([{ entity: { eid: one.task }, doc: { title: 'Add a map' } }])
  await o.ask(one.task, 'Can it have a map?')
  equal((await standing(o.g, o.app, o.gpt, NOW)).asks, [])
})

test('an agent sees who else is on the app, and who has gone quiet', async () => {
  let o = await opened()
  await changed(o.g, o.gpt, { target: o.app, did: 'app_files' }, NOW)
  let seen = async (now: number) =>
    (await o.list(now)).map((w) => [
      w.agent,
      w.person,
      w.now,
      w.yours,
    ])
  equal(await seen(NOW + 60_000), [['ChatGPT', o.ada, true, undefined]])
  equal(await seen(NOW + LEASE + 1), [['ChatGPT', o.ada, false, undefined]])
  equal(await workingOn(o.g, mint(), NOW), [])
})

test('a task the agent takes replaces the bare one, with what it changed', async () => {
  let o = await opened()
  let bare = await changed(o.g, o.gpt, { target: o.app, did: 'app_files' }, NOW)
  let task = mint()
  await o.g.apply([{ entity: { eid: task }, task: {}, doc: { title: 'Map' } }])
  await taken(o.g, o.gpt, task, NOW)
  equal(await status(o, bare.task), 'cancelled')
  equal((await workingOn(o.g, o.app, NOW)).map((w) => [w.task, w.title]), [
    [task, 'Map'],
  ])
  // Held by one, it is not another's to take until that one goes quiet.
  await taken(o.g, o.claude, task, NOW)
  equal((await workingOn(o.g, o.app, NOW))[0].now, true)
  await taken(o.g, o.claude, task, NOW + LEASE + 1)
  equal((await standing(o.g, o.app, o.claude, NOW + LEASE + 1)).task, task)
})

test('a release leaves its commit on the task and lets it go', async () => {
  let o = await opened()
  await changed(o.g, o.gpt, { target: o.app, did: 'app_files' }, NOW)
  let commit = 'a'.repeat(40)
  let { task } = await changed(o.g, o.gpt, {
    target: o.app,
    did: 'app_deploy',
    release: { commit, message: 'Add a map\n\nIt shows the farm.' },
  }, NOW)
  equal(await status(o, task), 'done')
  let [row] = await o.g.read(line`.commit.target=${task}&*`)
  equal(row.entity.eid, commit)
  equal((await workingOn(o.g, o.app, NOW)).map((w) => [w.title, w.now]), [
    ['Add a map', false],
  ])
  // More work goes on in it, and says so once.
  let next = await changed(o.g, o.gpt, { target: o.app, did: 'app_files' }, NOW)
  equal([next.task, next.asks[0]], [task, 'moved'])
  equal(await status(o, task), 'wip')
  equal((await standing(o.g, o.app, o.gpt, NOW)).asks, ['words'])
})

test('members read the request a task cites, and nothing else said there', async () => {
  let o = await opened()
  let { task } = await changed(o.g, o.gpt, { target: o.app, did: 'x' }, NOW)
  await o.ask(task, 'Can it have a map?')
  let { keepSaid } = await import('@yaks/connector/person-said')
  await keepSaid(o.g, {
    person: o.ada,
    agent: 'ChatGPT',
    conversation: 'ChatGPT chat',
    words: 'I am seeing the doctor.',
  })
  let read = async (person: string) =>
    (await seenBy(o.store, { person, member: true }).read(
      '.entry&.channel.name=connector&*',
    )).map((b) => (b.content as { body: string }).body).sort()
  equal(await read(o.bea), ['Can it have a map?'])
  equal((await read(o.ada)).length, 2)
})

test('a task made for an agent is never work for the Operator to take up', async () => {
  let o = await opened()
  let change = { target: o.app, did: 'app_files' }
  await changed(o.g, o.gpt, change, NOW)
  equal(await readyTasks(o.g, o.g), [])
  await changed(o.g, o.gpt, { ...change, release: {} }, NOW)
  equal(await readyTasks(o.g, o.g), [])
})

test("a helper's own lock on its task takes no end from a change and outlives a release", async () => {
  let o = await opened()
  let task = mint()
  let { session, opening = [] } = o.gpt
  await o.g.apply([
    ...opening,
    {
      entity: { eid: task },
      task: {},
      doc: { title: 'Map' },
      claim: { session },
    },
  ], { trusted: true })
  let change = { target: o.app, did: 'app_files' }
  let claim = async () =>
    (await o.g.get([task], ['claim']))[0].claim as Record<string, unknown>
  equal((await changed(o.g, o.gpt, change, NOW)).task, task)
  equal((await claim()).until ?? null, null)
  await changed(o.g, o.gpt, { ...change, release: {} }, NOW)
  equal((await claim()).session, session)
  equal((await workingOn(o.g, o.app, NOW + LEASE + 1))[0].now, true)
})

test('a finished task is not taken up again by the next change', async () => {
  let o = await opened()
  let trash = (target: string, now = NOW) =>
    changed(o.g, o.gpt, { target, did: 'app_delete' }, now)
  let first = await trash(o.app)
  await working(
    o.store,
    { person: o.ada, member: true },
    'task_update',
    { task: first.task, title: 'Trash the old site', status: 'done' },
    { agent: 'ChatGPT', conversation: 'ChatGPT chat' },
  )
  let next = await trash(mint(), NOW + 60_000)
  equal([next.task == first.task, next.title, next.asks[0]], [
    false,
    undefined,
    'name',
  ])
  equal(await status(o, first.task), 'done')
})

test("a release's task goes on with that app, and not with another", async () => {
  let o = await opened()
  let release = { message: 'Add a map' }
  let { task } = await changed(
    o.g,
    o.gpt,
    { target: o.app, did: 'app_deploy', release },
    NOW,
  )
  equal((await standing(o.g, o.app, o.gpt, NOW)).task, task)
  let other = await changed(
    o.g,
    o.gpt,
    { target: mint(), did: 'app_delete' },
    NOW + 60_000,
  )
  equal(other.task == task, false)
  equal(await status(o, task), 'done')
})
