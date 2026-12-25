// A directory write answers once it commits, before its effects' calls to
// other objects (graph.ts `directoryApart`). A seat written in a space tells
// its Operator (@yaks/directory/directory-graph `seatsHeard`), and hearing reads
// the space's seats back from the directory.
import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { mint } from '@yaks/graph'
import { SEATED } from './build-door.ts'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import type { Env } from './env.ts'
import { platform } from './testing.ts'

test("a seat's write answers before its space's Operator hears of it", async () => {
  let order: string[] = []
  let answered!: () => void
  let once = new Promise<void>((resolve) => answered = resolve)
  let BUILDER = {
    idFromName: (n: string) => n,
    get: () => ({
      fetch: async (r: Request) => {
        if (new URL(r.url).pathname == SEATED) {
          await Promise.race([
            once,
            new Promise((resolve) => setTimeout(resolve, 2_000)),
          ])
          order.push('heard')
        }
        return new Response(null, { status: 204 })
      },
    }),
  } as unknown as Env['BUILDER']
  let { env } = platform('secret', { BUILDER })
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  let [ada, bo] = [mint(), mint()]
  let owner = { 'x-yak-person': ada, 'x-yak-role': 'owner' }
  await dir.apply({
    entities: [
      { entity: { eid: ada }, person: {} },
      { entity: { eid: bo }, person: {} },
      { entity: { eid: '$space' }, space: { slug: 'ada', store: 'ada' } },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ada, role: 'owner' },
      },
    ],
  }, owner)
  let space = (await dir.space('ada'))!.eid
  order.length = 0
  await dir.apply({
    entities: [{
      entity: { eid: '$seat' },
      member: { space, person: bo, role: 'editor' },
    }],
  }, owner)
  order.push('answered')
  answered()
  await until(() => order.includes('heard'), { timeout: 3_000 })
  assertEquals(order, ['answered', 'heard'])
})
