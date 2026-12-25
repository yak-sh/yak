// The Worker weighs a deal with the names its own store holds, asked for on
// each request.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { rows as beasts } from './beasts_fixture.ts'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import { rows as items } from './items_fixture.ts'
import type { Bundle } from './net.ts'
import { flat } from './terrain.ts'
import { eidOf } from './villager-id.ts'
import { workerOf } from './worker.js'

seedDesigns()

let hero = crypto.randomUUID()
let slime = beasts.find((b) => comp(b, 'alias').name == 'beast:bogslime')!
let worker = workerOf(flat(5))
let check = async (take: string, names: Bundle[]) => {
  let answer = (line: string): Bundle[] =>
    line.startsWith('.beast_design')
      ? beasts.filter((b) => b.beast_design)
      : line == '.den'
      ? beasts.filter((b) => b.den)
      : line.startsWith('.alias')
      ? names
      : line == '.item_design'
      ? items
      : line.includes('&.player')
      ? [{
        entity: { eid: hero },
        player: {},
        created: { via: crypto.randomUUID(), at: '2026-12-24T09:00:00.000Z' },
      }]
      : []
  let env = {
    APP: {
      fetch: (path: string) => {
        let q = new URL(path, 'https://store.test/').searchParams.get('q')
        return Promise.resolve(Response.json(answer(q ?? '')))
      },
    },
  }
  let said = await worker.fetch(
    new Request('https://yourname.yaks.app/vale/deal/check', {
      method: 'POST',
      body: JSON.stringify({
        villager: eidOf('maren'),
        player: hero,
        give: '15 coin',
        take,
      }),
    }),
    env,
  )
  await said.body?.cancel()
  return said.status
}

test('a deal is weighed by the names the store holds when it is asked', async () => {
  let key = {
    entity: { eid: crypto.randomUUID() },
    alias: {},
    key: { of: slime.entity.eid, value: 'marsh:slime' },
  }
  try {
    assertEquals(await check('1 beast:bogslime', [slime]), 200)
    assertEquals(await check('1 marsh:slime', [slime]), 409)
    assertEquals(await check('1 marsh:slime', [slime, key]), 200)
  } finally {
    seedDesigns()
  }
})
