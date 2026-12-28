// A listing of one space keeps the lines it read in the caller's roster, so
// the next isolate reads one object rather than each app (T-7735).
import { listed } from './standing.ts'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { signedPlatform as platform } from './testing.ts'
import {
  app as fixture,
  space as home,
} from '../../packages/directory/testing.ts'
import type { Ctx } from './tools.ts'

let text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
let line = { kinds: [], shapes: [], commands: [], does: [], noted: false }

test("a space's listing keeps its lines beside those of the other spaces", async () => {
  await using scenario = platform()
  let { env, files } = scenario
  let person = crypto.randomUUID()
  let space = home()
  let app = fixture({
    eid: crypto.randomUUID(),
    source: 'ada/x/.releases/v2',
    version: 2,
  })
  files.held.set(
    `${space.store}/.declarations/${app.eid}/v2/2.json`,
    text({ vocab: {}, tools: {} }),
  )
  let elsewhere = `${crypto.randomUUID()} bo/y/.releases/v1 1`
  let older = `${app.eid} ada/x/.releases/v1 1`
  let key = `.rosters/${person}.json`
  files.held.set(key, text({ [elsewhere]: line, [older]: line }))
  let before = files.held.get(key)
  let ctx = { env, person } as unknown as Ctx
  await listed(ctx, [{ space, app }], { space: space.eid })
  for (let i = 0; i < 100 && files.held.get(key) == before; i++) {
    await new Promise((r) => setTimeout(r, 1))
  }
  let kept = JSON.parse(new TextDecoder().decode(files.held.get(key)!))
  let names = Object.keys(kept)
  assertEquals(names.length, 2)
  assertEquals(names.includes(elsewhere), true)
  assertEquals(names.includes(older), false)
  assertEquals(
    names.some((n) => n.startsWith(`${app.eid} ada/x/.releases/v2 `)),
    true,
  )
})
