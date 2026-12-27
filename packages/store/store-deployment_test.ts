import { assertEquals } from '@std/assert'
import type { Graph } from '@yaks/graph'
import {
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
  await deployment.arm()
  await deployment.arm()
  await deployment.work()
  await deployment.work()
  assertEquals(log, ['arm deploy', 'startup', 'ready'])
  assertEquals(slots.deployed, 'v2')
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
