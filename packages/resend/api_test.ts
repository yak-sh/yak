// How often each kind of request reaches Resend when it fails, and what the
// host's observer hears of it.
import { system } from '@yaks/fp'
import type { Observation } from '@yaks/outside'
import { equal, test } from '@yaks/testing'
import { ask } from './api.ts'
import { retrieved } from './receive.ts'

let fine = () => Response.json({})
let down = () => new Response('{}', { status: 503 })
let limited = () => new Response('{}', { status: 429 })
let refused = () => new Response('{}', { status: 403 })
let dropped = () => {
  throw new TypeError('connection closed')
}

// A door that gives each of `answers` in turn, the last one from then on.
let door = (...answers: (() => Response)[]) => {
  let asked = 0, heard: (boolean | string)[] = []
  return {
    seen: () => [asked, heard],
    fetch: async () => await answers[Math.min(asked++, answers.length - 1)](),
    clock: { ...system, pause: () => Promise.resolve() },
    observe: (e: Observation) =>
      void heard.push(e.kind == 'answered' ? e.kind : e.transient),
  }
}

type Case = [string, 'read' | 'never', (() => Response)[], unknown[]]

for (
  let [what, kind, answers, want] of [
    ['a read outlasts a hiccup', 'read', [down, dropped, fine], [3, [
      true,
      true,
      'answered',
    ]]],
    ['a read gives up after three', 'read', [down], [3, [true, true, true]]],
    ['a refusal is an answer', 'read', [refused], [1, ['answered']]],
    ['a write that may not repeat goes once', 'never', [down], [1, [true]]],
    ['nor after a dropped connection', 'never', [dropped], [1, [true]]],
    ['nor after a rate limit', 'never', [limited], [1, [true]]],
  ] as Case[]
) {
  test(what, async () => {
    let at = door(...answers)
    await ask(
      { name: 'x', replay: { kind } },
      'https://mail.test/x',
      {},
      (r) => r.json(),
      at,
    ).catch((e) => e)
    equal<unknown>(at.seen(), want)
  })
}

test('a received letter is read past a hiccup', async () => {
  let at = door(down, () => Response.json({ message_id: '<1@example.com>' }))
  let { mail } = await retrieved({ token: 'full-access', ...at }, 'email-1')
  equal(JSON.parse(mail).message_id, '<1@example.com>')
  equal(at.seen(), [2, [true, 'answered']])
})
