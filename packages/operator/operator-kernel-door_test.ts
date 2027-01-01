// What the platform's admin reads and writes in a space's store.
import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { WORKER_VERSION } from '@yaks/workerd/worker-version'
import { GRAPH, PACE } from './operator-graph.ts'
import { operatorMemory } from './testing.ts'
import { type KernelDoor, kernelDoor } from './operator-kernel-door.ts'
import { spacedAt } from './operator-root.ts'
import { SUMMARIES } from './operator-summary-move.ts'
import { readyTasks, reviewTasks, tasksChanged } from './operator-tasks.ts'

let applied: unknown[] = []
let lent = {
  open: () =>
    Promise.resolve({
      store: {
        g: {
          read: (q: string) => Promise.resolve([{ entity: { eid: 'a' }, q }]),
          apply: (rows: Bundle[], opts: unknown) => {
            if (rows[0].bad) throw new Error('broken')
            applied.push([rows, opts])
            return Promise.resolve(rows)
          },
        },
      },
      door: { reseat: () => {} },
    }),
  armed: () => undefined,
  arm: () => {},
  reads: (run: () => unknown) => run(),
  version: 'v7',
} as unknown as KernelDoor

let ask = (body: unknown, path = GRAPH) =>
  kernelDoor(
    new Request('https://builder' + path, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    lent,
  )

test('a read names the version the object runs', async () => {
  let answer = (await ask({ q: '.doc' }))!
  let [row] = await answer.json()
  equal([answer.headers.get(WORKER_VERSION), row.entity.eid], ['v7', 'a'])
})

test('bundles are applied as the admin, never as a row says', async () => {
  let row = { entity: { eid: 'a' }, doc: {} }
  await ask({ by: 'admin', check: true, bundles: [{ ...row, $actor: 'eve' }] })
  equal(applied, [[[{ ...row, $actor: { by: 'admin' } }], { check: true }]])
})

test('the admin writes a step as the system, and nothing beside it', async () => {
  let step = { entity: { eid: 's' }, step: { match: '$d .doc', write: [] } }
  let trusted = async (bundles: unknown[]) => {
    await ask({ by: 'admin', bundles })
    return (applied.at(-1) as [unknown, { trusted?: boolean }])[1].trusted
  }
  equal(await trusted([step]), true)
  equal(await trusted([step, { entity: { eid: 'a' }, doc: {} }]), undefined)
  equal(await trusted([{ ...step, carry: { row: 'a' } }]), undefined)
  let sub = { entity: { eid: 'w' }, wake: { for: 'ada' } }
  equal(
    await trusted([{ ...sub, watch: { query: '.mail', carry: true } }]),
    true,
  )
  equal(await trusted([{ ...sub, watch: { query: '.mail' } }]), undefined)
})

test('a path that is not the kernel’s door is left to the object', async () => {
  equal(await ask({}, '/wipe'), undefined)
})

test('rows copied from another graph keep the stamps they carry', async () => {
  let row = {
    entity: { eid: 'task-copied' },
    task: {},
    created: { by: 'jeff', at: '2025-11-03T09:00:00Z' },
    completed: { at: '2025-11-20T12:00:00Z', by: 'jeff' },
  }
  await ask({ carried: true, bundles: [row] })
  let [rows, opts] = applied.at(-1) as [unknown[], Record<string, unknown>]
  equal(
    [rows, opts.trusted, opts.stamp],
    [[{ ...row, carried: {} }], true, false],
  )
})

test('a carried task assigned to someone is told with its assignment', async () => {
  let at = '2025-11-03T09:00:00Z'
  let row = {
    entity: { eid: 'task-moved' },
    task: {},
    filed: { assignee: 'jeff' },
    created: { by: 'taskmaster', at },
  }
  await ask({ carried: true, bundles: [row] })
  let [rows] = applied.at(-1) as [Bundle[], unknown]
  equal(rows[0].notified, { at })
})

test('without carried, the same bundle is stamped now as the admin', async () => {
  let row = {
    entity: { eid: 'task-copied' },
    task: {},
    created: { by: 'jeff', at: '2025-11-03T09:00:00Z' },
  }
  await ask({ by: 'admin', bundles: [row] })
  let [rows] = applied.at(-1) as [unknown[], unknown]
  equal(rows, [{ ...row, $actor: { by: 'admin' } }])
})

test('a carried task reads back from a real store with its stamps unchanged', async () => {
  let { g } = operatorMemory()
  let jeff = crypto.randomUUID()
  await g.apply([
    { entity: { eid: jeff }, person: {}, doc: { title: 'Jeff' } },
  ], { trusted: true })
  let eid = crypto.randomUUID()
  let row = {
    entity: { eid },
    task: {},
    created: { by: jeff, at: '2025-11-03T09:00:00.000Z' },
    completed: { at: '2025-11-20T12:00:00.000Z', by: jeff },
  }
  let real = {
    ...lent,
    open: () => Promise.resolve({ store: { g }, door: { reseat: () => {} } }),
  } as unknown as KernelDoor
  let answer = await kernelDoor(
    new Request('https://builder' + GRAPH, {
      method: 'POST',
      body: JSON.stringify({ carried: true, bundles: [row] }),
    }),
    real,
  )
  equal(answer?.status, 200)
  let [back] = await g.get([eid])
  equal([back.created, back.completed], [row.created, row.completed])
})

test('copied rows are answered with how long to wait before more', async () => {
  let paced = async (ms: number) =>
    (await kernelDoor(
      new Request('https://builder' + GRAPH, {
        method: 'POST',
        body: JSON.stringify({
          carried: true,
          check: true,
          bundles: [{ entity: { eid: 'a' } }],
        }),
      }),
      { ...lent, pace: () => ms },
    ))!.headers.get(PACE)
  equal([await paced(0), await paced(42_000)], [null, '42000'])
})

test('a carried task and comment are not news to the space', async () => {
  let { g } = operatorMemory()
  let store = { g, marks: new Map([[SUMMARIES, 'done']]) }
  let [space, person, carried, waits, filed, said, link] = Array.from(
    { length: 7 },
    () => crypto.randomUUID(),
  )
  spacedAt(store, space)
  await g.apply([{ entity: { eid: person }, person: {} }], { trusted: true })
  let at = '2025-11-03T09:00:00.000Z'
  await kernelDoor(
    new Request('https://builder' + GRAPH, {
      method: 'POST',
      body: JSON.stringify({
        carried: true,
        bundles: [
          { entity: { eid: carried }, task: {}, created: { at, by: person } },
          { entity: { eid: waits }, task: {}, created: { at, by: person } },
          {
            entity: { eid: link },
            edge: { from: waits, to: carried },
            requires: {},
          },
          {
            entity: { eid: said },
            comment: { target: carried },
            doc: { body: 'Still needed' },
            created: { at, by: person },
          },
        ],
      }),
    }),
    {
      ...lent,
      open: () => Promise.resolve({ store, door: { reseat: () => {} } }),
    } as unknown as KernelDoor,
  )
  await g.apply([{ entity: { eid: filed }, task: {} }])
  let asked: string[] = []
  let review = () =>
    reviewTasks(
      store,
      () => Promise.resolve(person),
      (_, words) => Promise.resolve(!!asked.push(words)),
      Date.now() + 60_000,
    )
  await review()
  // The one that waited is ready only now, and is still not the Operator's.
  await g.apply([{ entity: { eid: carried }, completed: {} }])
  tasksChanged(store, [{ entity: { eid: carried }, completed: {} }])
  await review()
  let words = asked.join()
  equal(
    [filed, carried, waits].map((id) => words.includes(id)),
    [true, false, false],
  )
  let ready = await readyTasks(g, g)
  equal(ready.map((b) => b.entity.eid), [filed])
  let [comment] = await g.get([said])
  equal(comment.notified, { at })
})
