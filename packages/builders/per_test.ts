// `builder.per`: one build for each distinct value, found before a call is made.
import type { Binding, Bundle, Comp } from '@yaks/graph'
import { line as q } from '@yaks/query'
import { equal, test, throws } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { buildFor } from './build.ts'
import { code } from './code.ts'
import { ids, shop } from './testing.ts'
import { build } from './tools.ts'

let line = (eid: string, body: string): Bundle => ({
  entity: { eid },
  doc: { title: 'Line', body },
})
let builder = (per: string[]): Bundle => ({
  entity: { eid: ids.builder },
  builder: {
    query: '.doc.title=Line, doc.body=$text',
    to: toolEid('code'),
    immediate: true,
    per,
  },
})
let tool = (asked: unknown[]) =>
  code({
    name: 'code',
    description: 'Copy the text',
    answer: ({ binding }) => {
      asked.push(binding.vars.text)
      return {
        outputs: [{
          slot: 'main',
          inputs: [String(binding.entities[0])],
          components: { doc: { body: String(binding.vars.text) } },
        }],
      }
    },
  })

let inPlace = async () => {
  let asked: unknown[] = []
  let made = await shop({ tools: [tool(asked)] })
  await made.g.apply([line('a', 'one'), line('b', 'one'), builder(['text'])])
  await build(made.g, made.vocab, { builder: ids.builder }, null, {
    tools: [tool(asked)],
  })
  return { ...made, asked }
}
let shared = await inPlace()
let undone = await inPlace()
let away = await inPlace()

test('rows holding one value share one build, asked once', async () => {
  let { g, asked } = shared
  equal(asked, ['one'])
  equal((await g.read('.build')).length, 1)
  await g.apply([line('c', 'one')])
  equal(asked, ['one'])
})

test('a value changed and changed back is not asked again', async () => {
  let { g, asked } = undone
  await g.apply([line('a', 'two')])
  await g.apply([line('a', 'one')])
  equal(asked, ['one', 'two'])
})

test('a value no row holds goes stale and returns current without a call', async () => {
  let { g, asked } = away
  let run = (await buildFor(g, ids.builder, ['one']))!
  let state = async () => {
    let [b] = await g.get([run])
    let now = await g.read(q`.built.build=${run}&.built.current=true`)
    return [(b.build as Comp).stale, now.length]
  }
  equal(await state(), [false, 1])
  await g.apply([line('a', 'two'), line('b', 'two')])
  equal(await state(), [true, 0])
  await g.apply([line('b', 'one')])
  equal(await state(), [false, 1])
  equal(asked, ['one', 'two'])
})

test('two rows with one value in one write make one call for a runner', async () => {
  let { g } = await shop({}, [], [tool([])])
  await g.apply([builder(['text'])])
  await g.apply([line('a', 'one'), line('b', 'one')])
  let calls = await g.read(q`.call.to=${toolEid('code')}&*`)
  equal(calls.length, 1)
  let args = (calls[0].call as Comp).args as { binding: Binding; per: string[] }
  equal(args.per, ['text'])
})

test('only names any row that holds the value', async () => {
  let { g, vocab, asked } = await inPlace()
  let told = await build(
    g,
    vocab,
    { builder: ids.builder, only: ['b'] },
    null,
    { tools: [tool(asked)] },
  )
  equal(told, [(await buildFor(g, ids.builder, ['one']))!])
  equal(asked, ['one'])
})

test('a per name the query does not bind is refused', async () => {
  let { g, vocab } = await shop({ tools: [tool([])] })
  await g.apply([line('a', 'one'), {
    ...builder(['txt']),
    staged: {},
  }])
  await throws(
    () =>
      build(g, vocab, { builder: ids.builder }, null, {
        tools: [tool([])],
      }),
    'builder.per names $txt',
  )
})
