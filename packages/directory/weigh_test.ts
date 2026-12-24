// What a child stack tells its kernel after a write: its size, where it moved,
// and that someone's data changed.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Kernel } from '@yaks/platform/lent'
import { bare } from '@yaks/platform/lent'
import { plugins } from './graph.ts'
import { STEP } from './weigh.ts'

let child = (known = true) => {
  let size = 100
  let mark: string | null = null
  let told: number[] = []
  let changes = 0
  let failures: string[] = []
  let down = false
  let work: Promise<void> = Promise.resolve()
  let kernel: Kernel = {
    known: () => known,
    held: (bytes) => {
      if (down) return Promise.reject(new Error('down'))
      return Promise.resolve(told.push(bytes))
    },
    mark: { get: () => mark, put: (bytes) => mark = bytes },
    changed: () => changes++,
    wait: (w) => work = w,
    failed: (_error, request) => failures.push(request),
  }
  let host = { storage: { size: () => size } } as unknown as Parameters<
    typeof plugins
  >[0]
  let [plugin] = plugins(host, { store: { ...bare('soups', {}), kernel } })
  let write = async (bundle: Bundle) => {
    plugin.hooks!.effect!([bundle], undefined as never, undefined as never)
    await work
  }
  return {
    write,
    told,
    failures,
    changes: () => changes,
    grow: (bytes: number) => size += bytes,
    down: (v: boolean) => down = v,
  }
}
let soup = { entity: { eid: 'a' }, doc: { title: 'Soup' } }

test('a child tells its size once, then after a step of movement', async () => {
  let c = child()
  await c.write(soup)
  c.grow(STEP - 1)
  await c.write(soup)
  equal(c.told, [100])
  c.grow(1)
  await c.write(soup)
  equal(c.told, [100, 100 + STEP])
})

test('a size that failed to reach the kernel is told by the next write', async () => {
  let c = child()
  c.down(true)
  await c.write(soup)
  equal([c.told, c.failures], [[], ['meter bytes']])
  c.down(false)
  await c.write(soup)
  equal(c.told, [100])
})

test('a store its kernel does not know tells no size', async () => {
  let c = child(false)
  await c.write(soup)
  equal(c.told, [])
})

test("the store's own bookkeeping is no change to anyone's data", async () => {
  let c = child()
  await c.write({ entity: { eid: 'a' }, _seen: {} })
  equal(c.changes(), 0)
  await c.write(soup)
  equal(c.changes(), 1)
})
