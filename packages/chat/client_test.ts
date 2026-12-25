// How many times each kind of call reaches a platform, and what its caller is
// told when it does not get through.
import { clock, equal, ok, test } from '@yaks/testing'
import { CallFailed, type Observation } from '@yaks/outside'
import { Unsent } from '@yaks/host/senders'
import { type Act, client, READ } from './client.ts'

let toy = client({ service: 'toy', base: 'https://toy.example', scheme: 'Bot' })
let POST: Act = { name: 'message', method: 'POST' }
let KEYED: Act = {
  ...POST,
  replay: { kind: 'idempotency', key: 'k', supported: true },
}

let busy = (seconds: string) =>
  new Response('', { status: 429, headers: { 'retry-after': seconds } })
let down = () => new Response('', { status: 503 })
let lost = () => {
  throw new TypeError('connection reset')
}

// A platform answering each send in turn, the last answer repeated.
let answering = (...answers: (() => Response)[]) => {
  let sent = 0
  let paused: number[] = []
  let heard: Observation[] = []
  let at = {
    fetch:
      (() =>
        new Promise<Response>((done) =>
          done(answers[Math.min(sent++, answers.length - 1)]())
        )) as typeof fetch,
    clock: {
      ...clock(),
      pause: (ms: number) => Promise.resolve(void paused.push(ms)),
    },
    observe: (event: Observation) => void heard.push(event),
  }
  return {
    at,
    paused,
    kinds: () => heard.map((e) => e.kind),
    sent: () => sent,
  }
}
let asked = (act: Act, p: ReturnType<typeof answering>) =>
  toy.ask('T', act, '/x', 'Toy did not take it', p.at, { text: 'hi' })
    .then((got) => got.status, (e: Error) => e)

test('a read that meets a hiccup is asked again, and each failure is counted', async () => {
  let p = answering(down, lost, () => new Response('here'))
  equal(await asked(READ, p), 200)
  equal([p.sent(), p.paused], [3, [500, 1000]])
  equal(p.kinds(), ['attempt-failed', 'attempt-failed', 'answered'])
})

test('a read that never gets through is Unsent, already counted', async () => {
  let p = answering(down)
  let e = await asked(READ, p) as Unsent
  ok(e instanceof Unsent)
  equal([p.sent(), e.message], [3, 'Toy did not take it: 503'])
  equal((e.cause as CallFailed).counted, true)
})

test('a message that may have been taken is sent once and never offered again', async () => {
  for (let answer of [down, lost]) {
    let p = answering(answer)
    let e = await asked(POST, p)
    ok(e instanceof CallFailed)
    equal(p.sent(), 1)
  }
})

test('a message refused by a rate limit was not taken: it may go later, after the wait', async () => {
  let p = answering(() => busy('7'))
  let e = await asked(POST, p) as Unsent
  ok(e instanceof Unsent)
  equal([p.sent(), e.retry.after], [1, 7000])
})

test('a message with a key the platform checks is sent again until it is taken', async () => {
  let p = answering(lost, down, () => new Response('{}'))
  equal([await asked(KEYED, p), p.sent()], [200, 3])
})

test('a keyed message one attempt may have posted is not offered under a new key', async () => {
  let p = answering(lost, () => busy('1'))
  ok(await asked(KEYED, p) instanceof CallFailed)
  equal(p.sent(), 3)
})

test('a wait too long to take ends the call with that wait', async () => {
  let p = answering(() => busy('60'))
  let e = await asked(KEYED, p) as Unsent
  ok(e instanceof Unsent)
  equal([p.sent(), p.paused, e.retry.after], [1, [], 60_000])
})

test('a refusal is an answer, taken at once', async () => {
  let p = answering(() => new Response('no', { status: 403 }))
  equal([await asked(READ, p), p.sent(), p.kinds()], [403, 1, ['answered']])
})

test('a plain read hands back what the platform said when it stayed down', async () => {
  let p = answering(() => new Response('maintenance', { status: 503 }))
  equal(await toy.read('T', '/x', p.at), { status: 503, body: 'maintenance' })
  equal(p.sent(), 3)
})
