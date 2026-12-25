import { equal, test } from '@yaks/testing'
import { Unsent, Unsure } from '@yaks/host/senders'
import type { Observation } from '@yaks/outside'
import { exchange, Quiet, texted, Unanswered } from './carrier.ts'
import { lent, texters } from './plugin.ts'
import type { Provider } from './provider.ts'

// A carrier that fails each of these ways in turn, then answers.
let carrier = (...fails: Error[]) => {
  let sent = 0, seen: Observation[] = []
  let ask = (kind: 'read' | 'never') =>
    exchange(
      { service: 'acme', name: 'x', replay: { kind }, attempts: 2 },
      () => {
        let fail = fails[sent++]
        return fail ? Promise.reject(fail) : Promise.resolve('ok')
      },
      { observe: (e) => void seen.push(e) },
    )
  return { ask, sent: () => sent, seen }
}
let gone = () => new TypeError('reset')

test('a read a carrier drops goes once more and is counted; a write goes once', async () => {
  let read = carrier(gone())
  equal(await read.ask('read'), 'ok')
  equal([read.sent(), read.seen.map((e) => e.kind)], [2, [
    'attempt-failed',
    'answered',
  ]])
  let write = carrier(gone())
  let e = await write.ask('never').catch((e) => e)
  equal([e instanceof Unanswered, write.sent()], [true, 1])
})

test('a text is Unsure when its carrier may have taken it, Unsent when it was turned away', async () => {
  let dropped = carrier(gone())
  let e = await texted(() => dropped.ask('never')).catch((e) => e)
  equal([e instanceof Unsure, dropped.sent()], [true, 1])
  let busy = carrier(new Quiet('busy', true))
  let f = await texted(() => busy.ask('never')).catch((e) => e)
  equal([f instanceof Unsent, f.message, busy.sent()], [true, 'busy', 1])
})

let unsure = {
  sender: () => ({ send: () => Promise.reject(new Unsure('lost')) }),
}

test('an unanswered text fails where its provider cannot look for it later', async () => {
  let e = await lent('acme', unsure).send({ to: '+1', text: 'Hi' })
    .catch((e) => e)
  equal([e instanceof Unsure, e instanceof Unsent], [false, false])
})

test("a plugin's phone tells its host how the provider answers", () => {
  let observed = () => {}
  let given: unknown
  let provider: Provider = {
    sender: (o) => (given = o.observe, { send: () => Promise.resolve({}) }),
  }
  void texters('acme', provider)({ observed }).acme.cuts?.({ to: '', text: '' })
  equal(given, observed)
})
