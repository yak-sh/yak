import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { protocol } from './protocol.ts'

type Json = Record<string, unknown>

let server = () => {
  let built = protocol({ info: { name: 'test', version: '1' } })
  built.prompt('plain', {}, () => ({ messages: [] }))
  built.prompt(
    'work',
    { arguments: [{ name: 'app', required: true }] },
    () => ({ messages: [] }),
    (argument, _value, args) =>
      argument == 'app'
        ? [
          'Recipes',
          'chores',
          'recipes-old',
          ...args.space ? [args.space] : [],
        ]
        : [],
  )
  let ask = async (params: Json) =>
    (await built.answer(
      { jsonrpc: '2.0', id: 1, method: 'completion/complete', params },
      'legacy',
    )).reply as Json
  return { built, ask }
}
let values = (reply: Json) =>
  ((reply.result as Json).completion as Json).values as string[]

// A prompt that says what its argument may be is completed as the person
// types; anything else offers nothing, and a prompt nobody offers is refused.
test('completion offers what a prompt says its argument may be', async () => {
  let { built, ask } = server()
  assertEquals(built.capabilities().completions, {})
  let complete = (name: string, value: string, context?: Json) =>
    ask({
      ref: { type: 'ref/prompt', name },
      argument: { name: 'app', value },
      ...context ? { context: { arguments: context } } : {},
    })
  assertEquals(values(await complete('work', 'rec')), [
    'Recipes',
    'recipes-old',
  ])
  assertEquals(values(await complete('work', '')).length, 3)
  assertEquals(values(await complete('work', 'k', { space: 'kitchen' })), [
    'kitchen',
  ])
  assertEquals(values(await complete('plain', '')), [])
  assertEquals(
    values(
      await ask({
        ref: { type: 'ref/resource', uri: 'x://y' },
        argument: { name: 'a', value: '' },
      }),
    ),
    [],
  )
  assertEquals(
    ((await complete('nope', '')).error as Json).code,
    -32602,
  )
})

test('a server with no completing prompt does not claim completions', () => {
  let built = protocol({ info: { name: 'test', version: '1' } })
  built.prompt('plain', {}, () => ({ messages: [] }))
  assertEquals(built.capabilities().completions, undefined)
})

test('a prompt nobody offers, or one missing what it requires, is refused', async () => {
  let built = protocol({ info: { name: 'test', version: '1' } })
  built.prompt(
    'make',
    { arguments: [{ name: 'what', required: true }] },
    () => ({ messages: [] }),
  )
  let get = async (name: string, args: Json) =>
    (await built.answer({
      jsonrpc: '2.0',
      id: 1,
      method: 'prompts/get',
      params: { name, arguments: args },
    }, 'legacy')).reply as Json
  assertEquals(((await get('nope', {})).error as Json).code, -32602)
  assertEquals(((await get('make', {})).error as Json).code, -32602)
  assertEquals((await get('make', { what: 'x', extra: 'y' })).error, undefined)
})
