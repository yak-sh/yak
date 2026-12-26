// What the platform's admin reads and writes in a space's store.
import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { WORKER_VERSION } from '@yaks/workerd/worker-version'
import { GRAPH } from './operator-graph.ts'
import { type KernelDoor, kernelDoor } from './operator-kernel-door.ts'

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
