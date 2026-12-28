// What the platform's admin reads and writes in a space's store.
import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { WORKER_VERSION } from '@yaks/workerd/worker-version'
import { GRAPH } from './operator-graph.ts'
import { operatorMemory } from './testing.ts'
import { type KernelDoor, kernelDoor } from './operator-kernel-door.ts'
import { spacedAt } from './operator-root.ts'
import { SUMMARIES } from './operator-summary-move.ts'
import { reviewTasks } from './operator-tasks.ts'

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
  equal([rows, opts.trusted, opts.stamp], [[row], true, false])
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

test('a carried task and comment are not news to the space', async () => {
  let { g } = operatorMemory()
  let store = { g, marks: new Map([[SUMMARIES, 'done']]) }
  let [space, person, carried, filed, said] = Array.from(
    { length: 5 },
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
  await reviewTasks(
    store,
    () => Promise.resolve(person),
    (_, words) => Promise.resolve(!!asked.push(words)),
    1,
  )
  let words = asked.join()
  equal([words.includes(filed), words.includes(carried)], [true, false])
  let [comment] = await g.get([said])
  equal(comment.notified, { at })
})
