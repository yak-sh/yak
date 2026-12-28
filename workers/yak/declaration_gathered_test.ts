// A caller's declarations are kept together, so an isolate that holds none of
// them reads one object, not one per app (T-7735).
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { declarationOf, declarationsFor } from './declaration.ts'
import { signedPlatform as platform } from './testing.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Tally, tallying } from '@yaks/workerd/hops'

let space = { slug: 'ada', store: 'ada' } as Space
let appOf = (release = 'v1') => {
  let eid = crypto.randomUUID()
  return {
    eid,
    slug: `a${eid.slice(0, 6)}`,
    source: `ada/x/.releases/${release}`,
    version: 1,
  } as unknown as App
}
let declared = (app: App) => ({
  vocab: { $defs: { [app.slug]: {} } },
  tools: {},
})
let at = (app: App) => `ada/.declarations/${app.eid}/`
let settled = async (files: Map<string, Uint8Array>, key: string) => {
  for (let i = 0; i < 100 && !files.has(key); i++) {
    await new Promise((r) => setTimeout(r, 1))
  }
  return JSON.parse(new TextDecoder().decode(files.get(key)!))
}

test('a caller reading several declarations keeps them together', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  let apps = [appOf(), appOf(), appOf()]
  for (let app of apps) {
    files.held.set(
      at(app) + 'v1/1.json',
      new TextEncoder().encode(JSON.stringify(declared(app))),
    )
  }
  let holder = crypto.randomUUID()
  await declarationsFor(env, apps.map((app) => ({ space, app })), holder)
  let kept = await settled(files.held, `.declared/${holder}.json`)
  assertEquals(Object.keys(kept).sort(), apps.map(at).sort())
})

test('an isolate holding none of them reads the kept object once', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  let apps = [appOf(), appOf(), appOf(), appOf()]
  let holder = crypto.randomUUID()
  // Kept by another isolate; the apps' own declarations are not read.
  files.held.set(
    `.declared/${holder}.json`,
    new TextEncoder().encode(JSON.stringify(Object.fromEntries(
      apps.map((app) => [
        at(app),
        [at(app) + 'v1/1.json', JSON.stringify(declared(app))],
      ]),
    ))),
  )
  let tally: Tally = new Map()
  let read = await tallying(tally, async () => {
    await declarationsFor(env, apps.map((app) => ({ space, app })), holder)
    return Promise.all(apps.map((app) => declarationOf(env, space, app)))
  })
  assertEquals(read, apps.map(declared))
  assertEquals([tally.get('files') ?? 0, tally.get('r2.read')], [0, 1])
})

test('an app whose release moved is read again alone, from the bucket', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  let [same, moved] = [appOf(), appOf('v2')]
  let holder = crypto.randomUUID()
  files.held.set(
    `.declared/${holder}.json`,
    new TextEncoder().encode(JSON.stringify({
      [at(same)]: [at(same) + 'v1/1.json', JSON.stringify(declared(same))],
      [at(moved)]: [at(moved) + 'v1/1.json', '{"vocab":{},"tools":{}}'],
    })),
  )
  files.held.set(
    at(moved) + 'v2/1.json',
    new TextEncoder().encode(JSON.stringify(declared(moved))),
  )
  let tally: Tally = new Map()
  await tallying(
    tally,
    () =>
      declarationsFor(
        env,
        [same, moved].map((app) => ({ space, app })),
        holder,
      ),
  )
  // From the bucket, not through Files, whose cache seldom holds a new release.
  assertEquals([tally.get('files') ?? 0, tally.get('r2.read')], [0, 2])
  assertEquals(await declarationOf(env, space, moved), declared(moved))
})
