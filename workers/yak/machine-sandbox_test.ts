// `/api/machine/sandbox` through the kernel's own parts: a linked machine's
// provider against the door, with the containers in memory.
import { test, throws } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, mint } from '@yaks/graph'
import { KERNEL } from '@yaks/store/meta'
import { MACHINES_AWAKE } from '@yaks/platform/plans'
import { sign } from '@yaks/identity/token'
import {
  type Box,
  hold,
  RESTORING,
  SAVING,
  STATUS_SILENT,
} from '@yaks/sandbox/cloudflare'
import { spaceSandboxes } from '@yaks/sandbox/space'
import { sandboxes } from '../../packages/sandbox/testing.ts'
import { directory, over, stamp } from './directory.ts'
import type { Env } from './env.ts'
import { fetch as door } from './machine-link.ts'
import { purgedAll } from './sandbox.ts'
import { meta } from './speaks.ts'
import { preparedPlatform } from './testing.ts'

let SECRET = 'a probe secret'

let setup = async (tier: 'free' | 'plus' = 'plus') => {
  let box = sandboxes((cmd) => ({ stdout: `ran ${cmd}` }))
  let billed: string[] = []
  let get = (id: unknown) => ({
    ...box.WORKBENCH.get(id),
    bill: (space: string) => {
      billed.push(space)
      return Promise.resolve()
    },
  })
  let p = preparedPlatform(SECRET, {
    WORKBENCH: { ...box.WORKBENCH, get: get as unknown as () => Box },
  } as Partial<Env>)
  let at = meta(p.env)
  let ada = mint()
  await at.apply([
    { entity: { eid: ada }, person: {} },
    {
      entity: { eid: '$space' },
      doc: { title: 'ada' },
      space: { slug: 'ada', store: 'ada' },
    },
    {
      entity: { eid: '$a' },
      member: { space: '$space', person: ada, role: 'owner' },
    },
  ], { 'x-yak-person': ada, 'x-yak-role': 'owner' })
  let dir = directory({ fetch: over(at) })
  let space = (await dir.space('ada'))!
  let write = (row: Omit<Bundle, 'entity'>) =>
    stamp(p.env, { entities: [{ entity: { eid: space.eid }, ...row }] })
  await write({ tunnel: { id: mint(), service: mint(), adopted: true } })
  if (tier != 'free') {
    await at.apply([{
      entity: { eid: space.eid },
      plan: { tier },
    }], KERNEL)
  }
  let session = await sign(
    { person: ada, space: null, exp: Date.now() + 60_000 },
    SECRET,
  )
  let linked = await door(
    new Request('https://yaks.app/api/machine', {
      method: 'POST',
      headers: { cookie: `yak_session=${session}` },
      body: new URLSearchParams({ space: 'ada', do: 'link' }),
    }),
    p.env,
  )
  let { token } = await linked.json()
  let provider = spaceSandboxes({
    link: token,
    fetch: ((to: URL, init: RequestInit) =>
      door(new Request(to, init), p.env)) as typeof fetch,
  })
  return { at, ada, billed, box, env: p.env, provider, space, write }
}

let refusal = (work: Promise<unknown>) =>
  work.then(() => 'taken', (e) => e.code ?? e.message)

test('a linked machine works in a sandbox billed to its space, and disposing keeps its files', async () => {
  let { billed, box, provider, space } = await setup()
  let id = mint()
  let { workspace } = await provider.request!({ id })
  await workspace.write('a.txt', 'hello')
  assertEquals(billed, [space.eid])
  await provider.dispose({ id })
  assertEquals(box.alive.size, 0)
  await throws(() => workspace.read('a.txt'), 'disposed')
  await provider.restore!({ id })
  assertEquals(await workspace.read('a.txt'), 'hello')
})

test('a silent status read is asked again by the machine', async () => {
  let { box, provider } = await setup()
  let { workspace } = await provider.request!({ id: mint() })
  let run = await workspace.start('ls')
  let get = box.WORKBENCH.get, reads = 0
  box.WORKBENCH.get = (id) => {
    let one = get(id)
    return {
      ...one,
      getProcess: (process: string) =>
        reads++
          ? one.getProcess(process)
          : Promise.reject(new Error(STATUS_SILENT)),
    }
  }
  assertEquals((await workspace.look(run))?.exit, { code: 0 })
  assertEquals(reads, 2)
})

test('disposing waits out a save longer than one request', async () => {
  let { box, provider } = await setup()
  let id = mint()
  let { workspace } = await provider.request!({ id })
  await workspace.write('a.txt', 'hello')
  let get = box.WORKBENCH.get, waits: unknown[] = []
  box.WORKBENCH.get = (name) => {
    let one = get(name)
    return {
      ...one,
      destroy: (wait?: number) =>
        waits.push(wait) > 8
          ? one.destroy()
          : Promise.reject(new Error(SAVING)),
    }
  }
  await provider.dispose({ id })
  assertEquals(waits.length, 9)
  assertEquals(waits.every((wait) => Number(wait) < 50_000), true)
  await throws(() => workspace.read('a.txt'), 'disposed')
  await provider.restore!({ id })
  assertEquals(await workspace.read('a.txt'), 'hello')
})

test('a command waits out a restore longer than one request, and starts once', async () => {
  let { box, provider } = await setup()
  let { workspace } = await provider.request!({ id: mint() })
  let get = box.WORKBENCH.get, waits: unknown[] = []
  box.WORKBENCH.get = (name) => ({
    ...get(name),
    prepare: (wait?: number) =>
      waits.push(wait) > 8
        ? Promise.resolve()
        : Promise.reject(new Error(RESTORING)),
  })
  await workspace.start('make')
  assertEquals(waits.length, 9)
  assertEquals(waits.every((wait) => Number(wait) < 50_000), true)
  assertEquals(box.ran.filter((cmd) => cmd == 'make').length, 1)
})

test('the free plan offers a linked machine no sandbox', async () => {
  let { box, provider } = await setup('free')
  assertEquals(await refusal(provider.request!({ id: mint() })), 'plan')
  assertEquals(box.alive.size, 0)
})

test("a space whose month's seconds are spent wakes no sandbox", async () => {
  let { box, provider, write } = await setup()
  await write({
    spend: { month: new Date().toISOString().slice(0, 7), seconds: 36_000 },
  })
  assertEquals(await refusal(provider.request!({ id: mint() })), 'limit')
  assertEquals(box.alive.size, 0)
})

test("a machine's sandboxes are held to its plan and take no member's place", async () => {
  let { ada, at, provider, space } = await setup()
  await provider.request!({ id: mint() })
  await provider.request!({ id: mint() })
  assertEquals(await refusal(provider.request!({ id: mint() })), 'limit')
  let store = {
    read: (line: string) => at.query(line as never),
    apply: (rows: Bundle[]) => at.apply(rows, KERNEL),
  }
  assertEquals(await hold(store, space.eid, ada, 1), { held: true })
})

test('machines together leave the rest of the pool to members', async () => {
  let { at, provider } = await setup()
  let until = new Date(Date.now() + 60_000).toISOString()
  await at.apply(
    Array.from({ length: MACHINES_AWAKE }, () => ({
      entity: { eid: mint() },
      lent: { to: mint(), within: mint(), link: mint(), until },
    })),
    KERNEL,
  )
  assertEquals(await refusal(provider.request!({ id: mint() })), 'unavailable')
})

test("purging a space reaches a linked machine's files in either kind of container", async () => {
  let { env, provider, space } = await setup()
  await provider.request!({ id: mint() })
  let purged: string[] = []
  let kind = (name: string) => ({
    idFromName: (id: string) => id,
    get: () =>
      ({
        purge: () => {
          purged.push(name)
          return Promise.resolve()
        },
      }) as unknown as Box,
  })
  await purgedAll(
    { ...env, WORKBENCH: kind('WORKBENCH'), CODER: kind('CODER') },
    space,
  )
  assertEquals(purged, ['WORKBENCH', 'CODER'])
})

test('the directory admits only two simultaneous linked sandboxes on Plus', async () => {
  let { provider, box } = await setup()
  let results = await Promise.all(
    Array.from({ length: 3 }, () => refusal(provider.request!({ id: mint() }))),
  )
  assertEquals(results.sort(), ['limit', 'taken', 'taken'])
  assertEquals(box.alive.size, 2)
})

test('a platform allowance admits the linked machine on a free space', async () => {
  let { provider, write } = await setup('free')
  await write({
    compute_allowance: { seconds: 100_000, awake: 2, command: 900 },
  })
  let { workspace } = await provider.request!({ id: mint() })
  await workspace.start('echo custom')
})
