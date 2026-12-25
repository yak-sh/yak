import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { compared } from './requests.ts'
import { harness } from './testing.ts'

test('two requests are compared as each was sent, and a line dropped between them is the first change', async () => {
  let h = await harness()
  try {
    let at = (n: number) => `2026-12-25T15:00:0${n}.000Z`
    let line = (seq: number, comps: Record<string, unknown>) => ({
      entity: { eid: `e${seq}` },
      entry: { session: 's', seq },
      created: { at: at(seq) },
      ...comps,
    })
    let ask = (seq: number, through: string) =>
      line(seq, {
        ask: { through },
        usage: { input_tokens: seq * 10, cached_tokens: seq },
      })
    await h.g.apply([
      { entity: { eid: 's' }, session: {} },
      line(1, { content: { body: 'first' } }),
      ask(2, 'e1'),
      line(3, { content: { body: 'one' }, output: { source: 'e2' } }),
      line(4, { content: { body: 'second' } }),
      ask(5, 'e4'),
      line(6, { content: { body: 'third' } }),
      { ...ask(7, 'e6') },
      { entity: { eid: 'e1' }, archived: { at: at(6) } },
    ] as Bundle[], { trusted: true })
    let kept = await compared(h.g, 's', 5)
    assertEquals([kept.before.seq, kept.after.seq, kept.changed], [
      2,
      5,
      undefined,
    ])
    let dropped = await compared(h.g, 's')
    assertEquals([dropped.after.seq, dropped.after.cached_tokens], [7, 7])
    assertEquals(dropped.changed?.item, 0)
    assertEquals(dropped.changed?.before.includes('first'), true)
  } finally {
    await h.close()
  }
})
