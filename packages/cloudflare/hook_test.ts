import { equal, test } from '@yaks/testing'
import type { Observation } from '@yaks/outside'
import { pressed } from './hook.ts'

test('a deploy hook is pressed once, whatever it answers', async () => {
  let press = async (answer: () => Response) => {
    let sent = 0, seen: (boolean | string)[] = []
    let got = await pressed('https://hook.test/secret', {
      fetch: (async () => (sent++, await answer())) as typeof fetch,
      observe: (e: Observation) =>
        void seen.push(e.kind == 'answered' ? e.kind : e.transient),
    }).then((h) => h.said, () => 'unreached')
    return [sent, got, seen]
  }
  equal(await press(() => new Response('', { status: 503 })), [
    1,
    'refused 503',
    [true],
  ])
  equal(
    await press(() => {
      throw new TypeError('lost')
    }),
    [1, 'unreached', [true]],
  )
  equal(await press(() => Response.json({}, { status: 404 })), [
    1,
    'refused 404',
    ['answered'],
  ])
})
