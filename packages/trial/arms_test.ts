// A behavior round's run: an arm ends at its first miss, reported as it
// returns, and an arm with no miss runs to its passes.

import { equal, ok, test } from '@yaks/testing'
import { gather, load } from './round.ts'
import { run } from './run.ts'
import { open } from './testing.ts'

let g = await open()
let { round } = await load(g, {
  key: 'r',
  title: 'R',
  skill: 'standing',
  output: ['behavior'],
  behavior: true,
  using: { provider: 'codex', model: 'sol' },
  variants: [
    { key: 'good', title: 'Good', body: 'Read first.' },
    { key: 'bad', title: 'Bad', body: 'Go.' },
  ],
  cases: [{
    key: 'a',
    title: 'A',
    body: 'Do it.',
    behavior: {
      tools: [],
      require: [{ label: 'read', action: { tool: 'guide' } }],
    },
  }],
  plan: { variants: ['good', 'bad'], cases: ['a'], personas: [false] },
})
let asked: string[] = []
let lines: string[] = []
// The bad text passes once, then misses.
let asking = {
  ask: (c: { behavior?: { instructions: string } }) => {
    let text = c.behavior!.instructions
    asked.push(text)
    let pass = text != 'Go.' || asked.filter((t) => t == text).length < 2
    return Promise.resolve({
      reply: '',
      trace: {
        actions: pass ? [{ name: 'guide', args: {}, ok: true }] : [],
        requests: 1,
      },
    })
  },
}
let o = { cap: 1, asking, passes: 5, out: (l: string) => lines.push(l) }
await run(g, round, o)
let again = await run(g, round, o)

test('an arm ends at its first miss, and one with none runs to its passes', async () => {
  let count = (text: string) => asked.filter((t) => t == text).length
  equal([count('Read first.'), count('Go.')], [5, 2])
  equal((await gather(g, round)).filter((b) => b.writing).length, 7)
  equal(again.asked, 0)
})

test('a miss is reported as it returns', () => {
  let at = lines.findIndex((l) => l.startsWith('miss: '))
  ok(at > 0 && at < 7, lines.join('\n'))
})
