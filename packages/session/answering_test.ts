import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import { locked, store } from './testing.ts'

let line = (eid: string, body: string, kind: object = {}): Bundle => ({
  entity: { eid },
  entry: { session: 's' },
  content: { body },
  ...kind,
})
let reply = (eid: string, body: string) => line(eid, body, { output: {} })

// What each of the person's lines answers, as `answers` edges read back.
let answers = async (g: ReturnType<typeof locked>) =>
  (await g.read('.answers&.edge')).map((b) =>
    `${(b.edge as Comp).from} answers ${(b.edge as Comp).to}`
  ).sort()

test("a person's words answer the replies since they last spoke, the newest three", async () => {
  let g = locked(store())
  await g.apply([{ entity: { eid: 's' }, session: {} }])
  await g.apply([line('a', 'Any goals?')])
  await g.apply([
    reply('p', 'I propose four'),
    line('n', 'T-1 ended', { notice: {} }),
    reply('t', 'T-1 is rerunning'),
  ])
  await g.apply([line('y', 'those sound good')])
  // The first words answer nothing; a notice is nobody's answer to anything.
  assertEquals(await answers(g), ['y answers p', 'y answers t'])
  await g.apply([
    reply('r1', 'one'),
    reply('r2', 'two'),
    reply('r3', 'three'),
    reply('r4', 'four'),
    line('z', 'ok'),
  ])
  // An import writes the replies and the words in one batch.
  assertEquals((await answers(g)).filter((l) => l.startsWith('z')), [
    'z answers r2',
    'z answers r3',
    'z answers r4',
  ])
})
