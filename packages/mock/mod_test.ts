import { assertEquals } from '@std/assert'
import { sizeOf } from '@yaks/blob'
import { test } from '@yaks/testing'
import { mock } from './mod.ts'

let ask = (model: string, input?: Record<string, unknown>) => ({
  model,
  input,
  items: [{ kind: 'user' as const, text: 'Draw a puddle' }],
  tools: [],
})

test('the mock draws a free placeholder at the asked size', async () => {
  let kept: Uint8Array[] = []
  let model = mock({
    store: (bytes, media_type) => {
      kept.push(bytes)
      return Promise.resolve({ address: 'a', media_type, size: bytes.length })
    },
  })
  let reply = await model(ask('gpt-image-2.6-sunburst', { size: '2784x2176' }))
  assertEquals(reply.cost, 0)
  assertEquals(reply.artifacts?.[0].media_type, 'image/png')
  assertEquals(sizeOf(kept[0]), { w: 2784, h: 2176 })
  let [item] = (await mock()(ask('gpt-image-2.6-flare'))).items
  assertEquals(item.kind == 'image' && sizeOf(item.bytes), { w: 1024, h: 1024 })
})

test('the mock answers text, and questions, with fixed replies', async () => {
  let reply = await mock({ text: '{"fix":""}' })({
    ...ask('gpt-6.3-astra'),
    questions: {
      ok: { type: 'noul', instructions: 'Is it fine?' },
      pick: { type: 'choice', instructions: 'Which?', criteria: { a: 1 } },
    },
  })
  assertEquals(reply.items, [{ kind: 'assistant', text: '{"fix":""}' }])
  assertEquals(reply.answers, {
    ok: { type: 'noul', noul: 1 },
    pick: { type: 'choice', choice: 'a' },
  })
  assertEquals((await mock().info!('x'))?.price, { input: 0, output: 0 })
})
