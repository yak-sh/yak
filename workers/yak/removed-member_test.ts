// What a member leaves behind once removed: their token is refused at the app,
// and their files are words from outside the space (`heard`).
import { assertEquals } from '@std/assert'
import { ledger, mint } from '@yaks/identity/grants'
import { test } from '@yaks/testing'
import { validateToolInput } from '@yaks/vocab/tools'
import './html-rewriter.ts'
import { fetch } from './apps.ts'
import { preparedPlatform as platform } from './testing.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, SECRET } from '../../packages/identity/testing.ts'
import { type Ctx, TOOLS } from './tools.ts'

let p = platform(SECRET)
let { env } = p
let { dir } = await seeded(env, 'private', p.dir)
let space = (await dir.space('ada'))!
let BOB = crypto.randomUUID(), email = 'bob@yaks.test'
await dir.apply({
  entities: [{ entity: { eid: BOB }, person: {}, email: { address: email } }, {
    entity: { eid: '$seat' },
    member: { space: space.eid, person: BOB, role: 'editor' },
  }],
}, ADA_OWNS)
let run = (person: string, name: string, args: Record<string, unknown>) => {
  let ctx: Ctx = { env, dir, person, call: crypto.randomUUID() }
  let tool = TOOLS.find((t) => t.name == name)!
  return tool.run(ctx, validateToolInput(tool, args))
}
let at = { space: 'ada', app: 'cookbook' }
await run(BOB, 'app_files', { ...at, path: 'note.txt', content: 'from Bob' })
let { token } = await mint(SECRET, ledger(env.OAUTH_KV, dir)!, { person: BOB })
let read = async () => {
  let res = await fetch(
    visit('/cookbook/api/query?.doc', {
      headers: { authorization: `Bearer ${token}` },
    }),
    env,
  )
  await res.body?.cancel()
  return res.status
}
let heard = async () =>
  !!(await run(ADA, 'app_files', { ...at, path: 'note.txt' })).heard
let before = [await read(), await heard()]
await run(ADA, 'member_remove', { space: 'ada', email })
let status = await read(), outside = await heard()

test("a removed member's token is refused", () =>
  assertEquals([before[0], status], [200, 403]))

test("app_files hears a removed member's file, and not a member's", () =>
  assertEquals([before[1], outside], [false, true]))
