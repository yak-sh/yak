// A deal a villager's turn asks for is weighed before it is written, by the
// rules every page counts it by, and turned back with what would stand.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { whyNot } from './deal-rows.ts'
import { seedDesigns } from './designs_fixture.ts'
import { eidOf } from './villager-id.ts'

seedDesigns()

let maren = eidOf('maren'), hero = crypto.randomUUID()
let browser = crypto.randomUUID()
let now = Date.parse('2026-12-24T12:00:00.000Z')
let heroes = [{
  entity: { eid: hero },
  player: {},
  created: { via: browser, at: '2026-12-24T09:00:00.000Z' },
}]
let offer = (give: string, take: string) => ({
  villager: maren,
  player: hero,
  give,
  take,
})
let why = (
  asked: Parameters<typeof whyNot>[0],
  rows: Parameters<typeof whyNot>[1] = [],
) => whyNot(asked, rows, heroes, '', now)

test('a trade worth far more than it asks is turned back with the most it may give', () => {
  for (let give of ['2 Sting', '10 coin']) {
    assertStringIncludes(why(offer(give, '2 jelly'))!, 'at most 5 coin')
  }
  assertEquals(why(offer('4 coin', '2 jelly')), null)
})

test('a villager offering what they lack hears what they hold', () => {
  let said = why(offer('1 sting', '2 toadstone'))!
  assertStringIncludes(said, 'you do not have that')
  assertStringIncludes(said, '20 coin')
})

test('a new offer may promise what the one it replaces set aside', () => {
  let standing = {
    entity: { eid: crypto.randomUUID() },
    deal: { ...offer('15 coin', '1 beast:bogslime'), speaker: maren },
    created: { via: crypto.randomUUID(), at: '2026-12-24T11:59:00.000Z' },
  }
  assertEquals(why(offer('18 coin', '1 beast:bogslime'), [standing]), null)
  // A gift replaces no offer, so what it promised stays set aside.
  assertStringIncludes(
    why({ villager: maren, player: hero, give: '18 coin' }, [standing])!,
    'you do not have that',
  )
})

test('a deal naming nobody the store knows is turned back', () => {
  let stranger = { ...offer('4 coin', '2 jelly'), player: 'Bramble' }
  assertStringIncludes(why(stranger)!, "hero's id")
  assertStringIncludes(why({ ...stranger, villager: 'maren' })!, 'your own id')
})
