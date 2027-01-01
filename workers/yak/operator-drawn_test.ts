// What a conversation's page reads of its lines (operator-host.ts `drawnOf`):
// a call's completion without its answer, and never what a model was told.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { toolEid } from '@yaks/tools/result'
import { operatorStore } from './operator-store.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import { conversationOf } from '@yaks/operator/operator-host'
import { rootOf } from '@yaks/operator/operator-root'

let store = await operatorStore(durable())
let root = rootOf(crypto.randomUUID(), crypto.randomUUID())
let helper = crypto.randomUUID()
let line = (session: string, row: Omit<Bundle, 'entity'>, eid?: string) => ({
  entity: { eid: eid ?? crypto.randomUUID() },
  entry: { session },
  ...row,
})
let ask = (instructions: string) =>
  line(helper, { ask: {}, sending: { instructions } })
let preview = crypto.randomUUID(), spawn = crypto.randomUUID()
await store.g.apply([
  { entity: { eid: root }, session: {} },
  line(root, { content: { body: 'Show me the page.' } }),
  line(root, { call: { to: toolEid('app_preview'), args: {} } }, preview),
  line(root, {
    result: { call: preview, value: { image: 'SCREENSHOT' } },
    content: { body: 'Shown.' },
  }),
  line(root, { call: { to: toolEid('session_spawn'), args: {} } }, spawn),
  {
    entity: { eid: helper },
    session: {},
    spawned: { parent: root, call: spawn },
  },
  ask('Roll the dice.'),
  ask('Roll the dice.'),
  ask('Roll them again.'),
], { trusted: true })
let read = await conversationOf(store, '/operator', root)

test('a conversation shows a completed call without exposing its answer or value', () => {
  equal(read.html.includes('Used a tool'), true)
  for (let view of [read.html, JSON.stringify(read.lines())]) {
    equal(view.includes('Shown.'), false)
    equal(view.includes('SCREENSHOT'), false)
  }
})

test('a helper’s instructions are on neither its page nor its parent’s', async () => {
  let sent = JSON.stringify(read.lines())
  equal(
    ['Roll the dice.', 'Roll them again.'].map((s) => sent.includes(s)),
    [false, false],
  )
  let own = await conversationOf(store, '/operator', helper)
  let details = JSON.stringify(own.lines())
  equal(details.includes('Roll the dice.'), false)
})
