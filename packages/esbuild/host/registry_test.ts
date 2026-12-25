import { equal, test } from '@yaks/testing'
import { system } from '@yaks/fp'
import type { Observation } from '@yaks/outside'
import { asked } from './registry.ts'

// Asks a registry that gives each of `answers` in turn, reading text: how often
// it was asked, what was observed, and what came back or was thrown.
let ask = async (
  answers: (() => Response)[],
  read = (r: Response): Promise<string> => {
    if (!r.ok) throw new Error(`answered ${r.status}`)
    return r.text()
  },
) => {
  let sent = 0, seen: (boolean | string)[] = []
  let get = (async () => await answers[sent++]()) as typeof fetch
  let got = await asked(get, 'https://registry.test/x', read, {}, {
    clock: { ...system, pause: () => Promise.resolve() },
    observe: (e: Observation) =>
      void seen.push(e.kind == 'answered' ? e.kind : e.transient),
  }).catch((e: Error) => e.message)
  return [sent, got, seen]
}
let fine = () => new Response('whole')
let down = () => new Response('', { status: 503 })
let dropped = () => {
  throw new TypeError('connection lost')
}
let broken = () =>
  new Response(
    new ReadableStream({ start: (c) => c.error(new Error('cut off')) }),
  )

test('a registry hiccup is asked again', async () => {
  for (let hiccup of [down, dropped, broken]) {
    equal(await ask([hiccup, fine]), [2, 'whole', [true, 'answered']])
  }
})

test('a registry that stays down fails in its own words', async () => {
  let all = [true, true, true]
  equal(await ask([down, down, down]), [3, 'answered 503', all])
  equal(await ask([dropped, dropped, dropped]), [3, 'connection lost', all])
})

test('a refusal, or a whole answer nobody can read, is not asked again', async () => {
  let gone = () => new Response('', { status: 404 })
  equal(await ask([gone]), [1, 'answered 404', [false]])
  equal(
    await ask([fine], async (r) => {
      await r.text()
      throw new TypeError('damaged tarball')
    }),
    [1, 'damaged tarball', [false]],
  )
})
