// What the Operator's store answers a chat page's read of its conversation
// (operator-host.ts `conversationOf`), read from a store in memory.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { TAKE } from '@yaks/ux/conversation'
import { conversationOf } from './operator-host.ts'
import { operatorMemory } from './operator-testing.ts'

// A conversation past a page's first read: a step, the person's words, then
// more steps than a read of the newest lines holds.
let store = operatorMemory()
let growing = crypto.randomUUID(), person = crypto.randomUUID()
let said = ['Book the pavilion', 'And the north shelter']
let line = (text: string, output = false) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session: growing },
  content: { body: text },
  ...output ? { output: {} } : {},
})
await store.g.apply([
  {
    entity: { eid: growing },
    session: {},
    operator_session: { space: crypto.randomUUID(), person },
  },
  line('An earlier step', true),
  ...said.map((text) => line(text)),
  ...Array.from({ length: TAKE + 2 }, (_, i) => line(`Step ${i}`, true)),
  line('The newest request'),
], { trusted: true })
let words = async (from?: number) => {
  let { html } = await conversationOf(store, '/operator', growing, { from })
  let { document } = parseHTML(html)
  return {
    from: document.querySelector('[data-task]')?.getAttribute('data-from'),
    said: [...document.querySelectorAll('.Transcript_Bubble')]
      .map((b) => b.textContent),
  }
}

// A page reads again from where it began, so the steps that came since
// never slide the oldest words it shows out of what the read answers.
test('a read from where a page began holds every line since, however many steps came', async () => {
  equal(await words(1), {
    from: '1',
    said: [...said, 'The newest request'],
  })
  equal((await words()).said, ['The newest request'])
})
