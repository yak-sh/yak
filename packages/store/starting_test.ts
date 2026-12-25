import { clock, equal, test } from '@yaks/testing'
import { wake } from './starting.ts'

test('a store woken a moment ago is not woken again for every view', async () => {
  let woke: string[] = []
  let time = clock()
  let env = {
    CLOCK: time,
    STORE: {
      child: (_kind: string, name: string) => ({
        fetch: () => (woke.push(name), Promise.resolve(new Response(null))),
      }),
    },
  }
  let held: Promise<void>[] = []
  let view = (store: string) => wake(env, store, (w) => void held.push(w))
  view('a'), view('a'), view('b')
  await time.advance(9_999)
  view('a')
  await time.advance(1)
  view('a')
  await Promise.all(held)
  equal(woke.sort(), ['a', 'a', 'b'])
})
