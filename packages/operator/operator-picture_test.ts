// What a step's picture sends the kernel of the tools its asks were offered.
import { equal, test } from '@yaks/testing'
import { drawSeen, drawSteps, seePicture } from './operator-picture.ts'
import { operatorRender, paintWith } from './operator-render.ts'

let tool = (name: string) => ({
  name,
  description: `What ${name} does`,
  parameters: { type: 'object' },
})
// Each offer read from the store holds tools of its own.
let offers = new Map([
  ['a', [tool('read'), tool('write')]],
  ['b', [tool('write'), tool('read'), tool('draw')]],
])
let ask = (eid: string, seq: number, offer: string) => ({
  entity: { eid },
  entry: { session: 's', seq },
  ask: {},
  sending: { offer },
})
// A person's view draws a session's first ask, so a frame holds its offer.
let entries = [ask('one', 1, 'b'), ask('two', 2, 'a')]
let seen = seePicture({ offers })
let steps = [{
  task: 's',
  entries,
  from: 0,
  seen,
  stands: entries,
  finalized: [],
}]
let plain = (x: unknown) => JSON.parse(JSON.stringify(x))
let here = plain(drawSteps(steps))

test('a picture sends each distinct tool once, and draws every offer whole', () => {
  equal(seen.offered?.map((t) => t.name), ['read', 'write', 'draw'])
  equal(drawSeen(plain(seen)).offers, offers)
})

test('a step drawn by the kernel holds the tools of the ask it draws', async () => {
  let paint = paintWith({ fetch: (req) => operatorRender(req)! })
  let drawn = await paint('steps', steps, () => {
    throw new Error('drawn here')
  })
  equal(drawn, here)
  equal(here[0].operator.lines.offers, { b: offers.get('b') })
})

test('a kernel that does not know this form of picture leaves the drawing here', async () => {
  let paint = paintWith({
    fetch: () => Promise.resolve(new Response(null, { status: 400 })),
  })
  equal(await paint('steps', steps, () => 'here'), 'here')
})

test('an object from before the packed form is still drawn', async () => {
  let before = [{ ...steps[0], seen: { offers: Object.fromEntries(offers) } }]
  let answer = await operatorRender(
    new Request('https://kernel/_operator-render/steps', {
      method: 'POST',
      body: JSON.stringify(before),
    }),
  )!
  equal(await answer.json(), here)
})
