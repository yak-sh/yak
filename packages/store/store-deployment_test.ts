import { assertEquals } from '@std/assert'
import type { Graph } from '@yaks/graph'
import { stamp } from '@yaks/workerd/worker-version'
import {
  SETTLE,
  storeDeployment,
  type StoreDeploymentHost,
} from './store-deployment.ts'

// A platform store under Worker version `v2`, last deployed under `v1`.
let store = (over: Partial<StoreDeploymentHost> = {}) => {
  let slots: Record<string, string> = { deployed: 'v1' }
  let log: string[] = []
  let deployment = storeDeployment({
    app: () => false,
    version: () => 'v2',
    kernel: () => 'yak',
    now: () => 0,
    read: (key) => slots[key] ?? null,
    write: (key, value) => void (slots[key] = value),
    maintenance: (run) => run(),
    free: (run) => run(),
    graph: () => ({}) as Graph,
    lenses: () => null,
    plant: (rows) => rows,
    startup: () => Promise.resolve(log.push('startup')),
    commands: () => Promise.resolve(log.push('commands')),
    ready: () => void log.push('ready'),
    ring: () => Promise.resolve(null),
    arm: (at, why) => Promise.resolve(at != null && log.push(`arm ${why}`)),
    soon: () => 1,
    moves: () => false,
    drafts: () => false,
    analyze: () => 0,
    yielded: () => Promise.resolve(),
    report: (_error, request) => void log.push(`report ${request}`),
    ...over,
  })
  return { deployment, slots, log }
}

Deno.test('a platform store arms once for a version, and its alarm runs the pass once', async () => {
  let { deployment, slots, log } = store()
  await deployment.arm(new Headers())
  await deployment.arm(new Headers())
  await deployment.work()
  await deployment.work()
  assertEquals(log, ['arm deploy', 'startup', 'ready'])
  assertEquals(slots.deployed, 'v2')
})

// A request's headers from a Worker's version, uploaded at this minute.
let from = (id: string, minute: number, worker = 'yak') => {
  let headers = new Headers()
  stamp(headers, { id, at: `2026-12-28T12:0${minute}:00Z`, worker })
  return headers
}

Deno.test('a kernel that goes live after the store has its data installed once the one before is gone', async () => {
  let now = 0
  let kept = store({ now: () => now })
  let { slots, log } = kept, { deployment } = kept
  slots.deployed = 'v2'
  slots.kernel = JSON.stringify({ id: 'k1', at: '2026-12-28T12:01:00Z' })
  await deployment.arm(from('k1', 1))
  await deployment.arm(from('b9', 9, 'yak-builder'))
  assertEquals(await deployment.work(), null)
  assertEquals(log, [])

  await deployment.arm(from('k2', 2))
  // Both versions answer for a while, and only the newer is waited for.
  await deployment.arm(from('k1', 1))
  await deployment.arm(from('k2', 2))
  assertEquals(log, ['arm kernel deploy'])
  now = SETTLE - 1
  assertEquals(await deployment.work(), SETTLE)
  // The object is evicted meanwhile, and its alarm starts another.
  deployment = store({
    now: () => now,
    read: (key) => slots[key] ?? null,
    write: (key, value) => void (slots[key] = value),
    startup: () => Promise.resolve(log.push('startup')),
    ready: () => void log.push('ready'),
  }).deployment
  now = SETTLE
  assertEquals(await deployment.work(), null)
  await deployment.arm(from('k2', 2))
  await deployment.arm(from('k1', 1))
  assertEquals(await deployment.work(), null)
  assertEquals(log, ['arm kernel deploy', 'startup', 'ready'])
  let { id, due } = JSON.parse(slots.kernel)
  assertEquals([id, due], ['k2', undefined])
})

Deno.test('a pass leaves the alarm its rows and statistics', async () => {
  let { deployment, log } = store({ moves: () => true, analyze: () => 3 })
  await deployment.pass()
  assertEquals(log, ['startup', 'ready', 'arm mover', 'arm statistics'])
})

Deno.test('statistics take a bounded run of tables, then come back for the rest', async () => {
  let left = 60
  let { deployment } = store({ analyze: (tables) => left -= tables })
  assertEquals(await deployment.statistics(), 1)
  assertEquals(left, 10)
  assertEquals(await deployment.statistics(), null)
  assertEquals(left, 0)
})

Deno.test('a failed analysis is reported and tried again by the next alarm', async () => {
  let failing = true
  let { deployment, log } = store({
    analyze: (tables) => {
      if (tables && failing) throw new Error('disk')
      return failing ? 1 : 0
    },
  })
  assertEquals(await deployment.statistics(), null)
  assertEquals(log, ['report planner statistics'])
  failing = false
  assertEquals(await deployment.statistics(), null)
})
