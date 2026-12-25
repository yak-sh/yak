import { bare } from './bare.ts'
import { equal, ok, test, throws } from './mod.ts'

type Declared = { name: string; body: () => unknown; skip?: boolean }
let declaring = () => {
  let list: Declared[] = []
  let declare = bare((name, body, options) =>
    list.push({ name, body, skip: options?.skip })
  )
  return { list, declare }
}

test('every form of Deno.test declares its test', () => {
  let { list, declare } = declaring()
  let ran: string[] = []
  let fn = (t: { name: string }) => ran.push(t.name)
  declare('name and body', fn)
  declare({ name: 'definition', fn })
  declare('options between', { permissions: 'none' }, fn)
  declare({ name: 'options first' }, fn)
  declare(function named(t: { name: string }) {
    fn(t)
  })
  declare.only('only', fn)
  for (let t of list) t.body()
  equal(ran, [
    'name and body',
    'definition',
    'options between',
    'options first',
    'named',
    'only',
  ])
  ok(list.every((t) => !t.skip))
})

test('an ignored Deno.test is declared skipped', () => {
  let { list, declare } = declaring()
  declare.ignore('one', () => {})
  declare({ name: 'two', ignore: true, fn: () => {} })
  equal(list.map((t) => [t.name, t.skip]), [['one', true], ['two', true]])
})

test('a failing step fails its Deno.test', async () => {
  let { list, declare } = declaring()
  declare('steps', async (t: import('./bare.ts').Context) => {
    equal(await t.step('passes', () => {}), true)
    equal(await t.step({ name: 'skipped', ignore: true, fn: () => {} }), false)
    await t.step('fails', () => {
      throw new Error('step failed')
    })
  })
  await throws(() => list[0].body() as Promise<unknown>, /step failed/)
})

let collected = false
globalThis.Deno?.test(
  'a bare Deno.test in a file the runner loads runs',
  () => {
    collected = true
  },
)
test('the runner ran the Deno.test declared above', () => ok(collected))
