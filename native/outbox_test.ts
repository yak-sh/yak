import { equal, test } from '@yaks/testing'
import {
  backoff,
  flushing,
  type Letter,
  outbox,
  type Posted,
} from './outbox.ts'

let shelf = () => {
  let kept = new Map<string, string>()
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  }
}
let letter = (request: string): Letter => ({
  request,
  to: 'operator',
  say: `words ${request}`,
  files: [],
  at: 0,
})
let settle = () => new Promise((done) => setTimeout(done))

// A box with a post that answers what `answers` says for each request, in
// turn (a thrown answer is the network), and a clock woken by hand.
let rig = (answers: Record<string, (Posted | 'down')[]>) => {
  let box = outbox(shelf(), 'out')
  let posted: string[] = [], waits: number[] = []
  let wake: (() => void) | undefined
  let flush = flushing({
    box,
    post: (l) => {
      posted.push(l.request)
      let got = answers[l.request].shift()!
      return got == 'down'
        ? Promise.reject(new TypeError('Network request failed'))
        : Promise.resolve(got)
    },
    wait: (ms, w) => (waits.push(ms), wake = w, () => wake = undefined),
  })
  return { box, posted, waits, flush, wake: () => wake?.() }
}

test('messages go in the order sent, and leave the box once taken', async () => {
  let r = rig({ a: [{ taken: true }], b: [{ taken: true }] })
  r.box.add(letter('a'))
  r.box.add(letter('b'))
  r.flush.kick()
  await settle()
  equal(r.posted, ['a', 'b'])
  equal(r.box.all(), [])
})

test('one that reached nobody waits, then goes again under its own id', async () => {
  let r = rig({ a: ['down', 'down', { taken: true }] })
  r.box.add(letter('a'))
  r.flush.kick()
  await settle()
  r.wake()
  await settle()
  equal(r.waits, [1000, 2000])
  r.wake()
  await settle()
  equal(r.posted, ['a', 'a', 'a'])
  equal(r.box.all(), [])
})

test('a kick tries at once, from the first wait again', async () => {
  let r = rig({ a: ['down', 'down', { taken: true }] })
  r.box.add(letter('a'))
  r.flush.kick()
  await settle()
  r.flush.kick()
  await settle()
  equal(r.waits, [1000, 1000])
})

test('a refused one stays with its reason, and the next still goes', async () => {
  let r = rig({
    a: [{ refused: 'Too big.' }, { taken: true }],
    b: [{ taken: true }],
  })
  r.box.add(letter('a'))
  r.box.add(letter('b'))
  r.flush.kick()
  await settle()
  equal(r.box.all().map((l) => [l.request, l.refused]), [['a', 'Too big.']])
  r.box.again('a')
  r.flush.kick()
  await settle()
  equal(r.box.all(), [])
})

test('the wait grows to half a minute', () => {
  equal([1, 2, 3, 6, 9].map(backoff), [1000, 2000, 4000, 30_000, 30_000])
})
