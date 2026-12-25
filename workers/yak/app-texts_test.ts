import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { Blocked, replies, type Text } from '@yaks/phone'
import { Unsent } from '@yaks/host/senders'
import {
  heard,
  joinerEid,
  lineAnswering,
  PILOT,
  sentBy,
  signsUp,
} from './app-texts.ts'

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

let asked = async (
  role: string | null,
  { sent = true, down = false } = {},
) => {
  let answer = lineAnswering(() =>
    Promise.resolve({
      accountFor: () =>
        Promise.resolve({
          sent: (since: string) =>
            down
              ? Promise.reject(new Unsent('down'))
              : Promise.resolve([{ id: 'a', at: since }]),
        }),
      campaignOf: () => Promise.resolve(null),
    } as unknown as Awaited<
      ReturnType<Parameters<typeof lineAnswering>[0]>
    >)
  )
  let res = await answer(
    {
      req: new Request('https://a.test/api/line' + (sent ? '?sent' : '')),
      env: { CLOCK: { now: () => Date.parse('2026-11-02T00:00:00Z') } },
      path: '/line',
      space: {},
      app: { access: 'private', phone: LINE },
      who: { role },
      refuse: () => new Response('null', { status: 401 }),
      json: (status: number) => new Response('null', { status }),
    } as unknown as Parameters<typeof answer>[0],
  )
  return [res!.status, await res!.json()]
}

test('the line is told to readers, and its last day of texts only to writers', async () => {
  assertEquals(await asked('editor'), [200, {
    number: LINE,
    sent: [{ id: 'a', at: '2026-11-01T00:00:00.000Z' }],
  }])
  assertEquals(await asked('viewer', { sent: false }), [200, {
    number: LINE,
    campaign: null,
  }])
  assertEquals((await asked('viewer'))[0], 401)
  assertEquals((await asked(null, { sent: false }))[0], 401)
  assertEquals((await asked('editor', { down: true }))[0], 503)
})
