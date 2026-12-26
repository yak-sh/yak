import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { Blocked, replies, type Text } from './mod.ts'
import { heard, joinerEid, PILOT, sentBy, signsUp } from './app-texts.ts'

test('a text signs up when its sender is new or asks to join, and has not said STOP', () => {
  let cases: [string, boolean, boolean, boolean][] = [
    ['Are the kids classes on?', false, false, true],
    ['Are the kids classes on?', true, false, false],
    ['Join', true, false, true],
    ['  JOIN prayer list', true, false, true],
    ['joined us last week', true, false, false],
    ['JOIN', false, true, false],
    ['hello', false, true, false],
  ]
  for (let [text, known, stopped, want] of cases) {
    assertEquals(signsUp(text, known, stopped), want, text)
  }
})

let LINE = '+12695550199', ANA = '+12695550142'

test('a text leaves from the number it owes, else the app’s, else the pool in a paid space, else the platform’s to who agreed', async () => {
  let lines = {
    pooled: () => Promise.resolve({ number: '+18885550100', via: 'pool' }),
    agreed: (to: string) => Promise.resolve(to == ANA ? ANA : undefined),
  }
  let said = { to: ANA, text: 'hi' }
  let owed = { ...said, from: LINE, confirmation: { id: 'c', via: 'voipms' } }
  assertEquals(
    await sentBy(owed as unknown as Text, '+1', true, lines),
    { from: LINE, via: 'voipms' },
  )
  assertEquals((await sentBy(said, LINE, true, lines)).from, LINE)
  assertEquals(await sentBy(said, null, true, lines), {
    from: '+18885550100',
    via: 'pool',
  })
  assertEquals((await sentBy(said, null, false, lines)).from, null)
  await assertRejects(
    () => sentBy({ ...said, to: LINE }, null, false, lines),
    Blocked,
    PILOT,
  )
})

let words = () => Promise.resolve(replies('Locust Grove'))
let text = async (
  said: string,
  known: Partial<Parameters<typeof heard>[1]> = {},
  answering: typeof words | null = words,
) => {
  let out = await heard(
    {
      id: 'in-1',
      from: ANA,
      to: LINE,
      text: said,
      at: '2026-11-02T00:00:00Z',
      rcs: false,
      media: [],
    },
    { people: ['ana'], stopped: false, again: false, ...known },
    answering,
  )
  return {
    ...out,
    answers: out.bundles.filter((b) => b.deliver)
      .map((b) => (b.doc as { body: string }).body),
    joined: out.bundles.some((b) => b.entity.eid == joinerEid(ANA)),
  }
}

test('a keyword is answered once, a stranger who joins is kept, and other news reaches sign-up', async () => {
  let said = await words()
  assertEquals((await text('STOP')).answers, [said.stop])
  assertEquals((await text('HELP', { again: true })).answers, [])
  // A YES is read as START only from a number that said STOP.
  assertEquals((await text('Yes')).answers, [])
  assertEquals((await text('Yes', { stopped: true })).answers, [said.start])
  let join = await text('JOIN', { people: [] })
  assertEquals([join.joined, join.signup], [true, false])
  assertEquals((await text('Is there class?', { people: [] })).signup, true)
  let quiet = await text('STOP', {}, null)
  assertEquals([quiet.answers, quiet.signup], [[], false])
})
