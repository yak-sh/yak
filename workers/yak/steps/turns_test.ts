// An app's model turns, claimed by yak-steps and run by the kernel over the
// store's door: each asked of the model once, whoever else is asked to run it
// and wherever an earlier run was cut.
import type { Event } from '@yaks/effects'
import type { Bundle, Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { AppAbout } from '@yaks/platform/app-letters'
import { cleanup, equal, test, until } from '@yaks/testing'
import { d1 } from '../../../packages/d1/testing.ts'
import type { D1Like } from '@yaks/d1'
import { vale } from '../models-probe.ts'
import { relayDoor } from '../relay-door.ts'

let FLASH = '@cf/deepseek-ai/deepseek-v4.1-flash-1017'
let using = {
  model: FLASH,
  provider: identityEid('provider', ['workers-ai']),
}
let line = (session: string, more: Record<string, unknown> = {}): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session },
  content: { body: 'Hello' },
  ...more,
})

test('a turn another kernel isolate is running is asked of the model once', async () => {
  let answer = Promise.withResolvers<{ response: string }>()
  let heard = new Set<string>()
  let v = await vale(() => answer.promise, {
    steps: (effect) => void heard.add(effect),
  })
  cleanup(v.close)
  let s = crypto.randomUUID()
  let sent = await v.send('/apply', [
    { entity: { eid: s }, session: {} },
    line(s, { using }),
  ])
  equal(sent.status, 200, await sent.text())
  await until(() => v.asked.length, { label: 'the turn under way' })
  // Each relayed run has a graph and a lease holder of its own, as one in
  // another isolate does.
  let over = false
  let second = relayDoor(v.env).effectFor(
    { store: 'ada/vale', app: v.app.eid, preview: null } as AppAbout,
    'session_run',
    {
      kind: 'created',
      entity: { eid: s },
      name: 'session',
      at: new Date().toISOString(),
    } as Event,
    true,
  ).finally(() => over = true)
  await new Promise((done) => setTimeout(done, 400))
  equal([v.asked.length, over], [1, false])
  answer.resolve({ response: 'Welcome.' })
  equal((await second).error, undefined)
  await v.settled()
  equal(v.asked.length, 1)
  let replies = await v.read(`.entry.session=${s}&.output&*`)
  equal(replies.map((r) => (r.content as Comp).body), ['Welcome.'])
  equal(heard.has('session_input') || heard.has('session_run'), true)
})

test('a turn cut off after it was sent is not asked of the model again', async () => {
  let heard = new Set<string>()
  let v = await vale(() => ({ response: 'Welcome.' }), {
    steps: (effect) => void heard.add(effect),
    // Recovering an ask reads the keys its provider was reached with.
    env: {
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(3))),
    },
  })
  cleanup(v.close)
  let s = crypto.randomUUID()
  await v.send('/apply', [
    { entity: { eid: s }, session: {} },
    line(s, { using }),
  ])
  await v.settled()
  equal(v.asked.length, 1)
  let [first] = await v.read(`.entry.session=${s}&.ask&*`)
  // What a run whose isolate ended mid-request leaves: an ask still in flight.
  let next = line(s), cut = crypto.randomUUID()
  let left = await v.kernel('/apply', [next, {
    entity: { eid: cut },
    entry: { session: s },
    ask: { to: (first.ask as Comp).to, through: next.entity.eid },
    using: first.using,
    attempt: { by: crypto.randomUUID() },
  }])
  equal(left.status, 200, await left.text())
  await v.settled()
  equal(v.asked.length, 1)
  let [ask] = await v.read(`.entity.eid=${cut}&*`)
  equal((ask.interrupted as Comp)?.code, 'restart')
  equal(
    ['session_result', 'models_install', 'builder_install']
      .filter((e) => !heard.has(e)),
    [],
  )
})
