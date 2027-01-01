// read_open opens one of the Reads a transcript's persona names, in full, by
// the id its text gives or its title, whether the persona reads it itself or
// through a base kept elsewhere, and nothing that is not one of its Reads.
import { memory } from './memory.ts'
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { link } from '@yaks/edge'
import type { Bundle } from '@yaks/graph'
import { begin } from '@yaks/session/begin'
import { readOpen } from './worn.ts'

let HANDLED = crypto.randomUUID()
let h = memory()
let bases = memory()
let doc = (eid: string, title: string, body: string) => ({
  entity: { eid },
  doc: { title, body },
})
await bases.g.apply([
  { entity: { eid: 'platform' }, persona: {}, doc: { title: 'Platform' } },
  doc('calls', 'Calls', 'Speak slowly on a call.'),
  doc('secret', 'Secret', 'Not a Read.'),
  doc(HANDLED, 'Handled', 'Named by its handle.'),
  link('platform', 'reads', 'calls'),
  link('platform', 'reads', HANDLED),
  {
    entity: { eid: 'place' },
    topic: { name: 'place' },
    doc: { title: 'Place', body: 'Where apps live.\n\nIt has an address.' },
  },
  {
    entity: { eid: 'plan' },
    topic: { name: 'plan' },
    doc: { title: 'Plan', body: 'What a place may use.\n\nFree or paid.' },
  },
  doc('guests', 'Guests', 'They have public reads.'),
  doc('prices', 'Prices', 'Ten dollars.'),
  link('platform', 'contains', 'place'),
  link('place', 'contains', 'guests', 1),
  link('place', 'contains', 'plan', 2),
  link('plan', 'contains', 'prices'),
])
await h.g.apply([
  {
    entity: { eid: 'space' },
    persona: { base: 'platform' },
    doc: { title: 'Space' },
  },
  doc('voices', 'Your voices', 'cedar, marin'),
  link('space', 'reads', 'voices'),
])
let session = await begin(h.g, 'hello', { persona: 'space', using: {} })
let tool = readOpen({ bases: bases.g.storage })
let open = async (read: string) => {
  let [said] = await tool.run!(
    {
      entity: { eid: 'c' },
      call: { args: { read } },
      $actor: { via: session },
    } as Bundle,
    h.g,
  ) as Bundle[]
  return String((said.content as { body: string }).body)
}

test("a Read opens in full by its title or its id, its own or its base's", async () => {
  equal((await open('Your voices')).endsWith('cedar, marin'), true)
  equal((await open('calls')).endsWith('Speak slowly on a call.'), true)
})

test('what is not one of the Reads is refused, naming the Reads', async () => {
  await assertRejects(() => open('secret'), Error, 'your Reads are')
})

test('a Read opens by its short handle, with or without the #', async () => {
  let handle = HANDLED.replaceAll('-', '').slice(0, 10)
  for (let read of [handle, '#' + handle]) {
    equal((await open(read)).endsWith('Named by its handle.'), true)
  }
})

test('a topic opens with what is below it, and each of those opens too', async () => {
  let place = await open('Place')
  equal(place.includes('It has an address.'), true)
  equal(/- \S+ Guests\n- \S+ Plan: What a place may use\.$/.test(place), true)
  equal(place.includes('They have public reads.'), false)
  equal((await open('Guests')).endsWith('They have public reads.'), true)
  equal((await open('Prices')).endsWith('Ten dollars.'), true)
})
