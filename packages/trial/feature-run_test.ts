import { equal, test } from '@yaks/testing'
import { choices, offering } from './feature-run.ts'

let tool = {
  name: 'role_set',
  description: 'Define a role',
  parameters: { type: 'object' },
  readOnly: false,
}
let door = { instructions: 'a'.repeat(5000), tools: [tool] }

test('on-demand and upfront sittings use the same connector tools', async () => {
  let native = { toolSearch: true as const }
  let upfront = await offering(door, 'upfront', native, 'claude')
  let search = await offering(door, 'deferred', native, 'claude')
  let fallback = await offering(door, 'deferred', {}, 'codex')
  equal([upfront.loading, search.loading, fallback.loading], [
    'upfront',
    'native-search',
    'tool-load',
  ])
  equal([
    upfront.instructions.length,
    search.instructions.length,
    fallback.instructions.length,
  ], [5000, 4096, 5000])
  equal(upfront.tools, [{ ...tool, deferred: false }])
  equal(search.tools, [{ ...tool, deferred: true }])
  equal(fallback.tools, search.tools)
  equal(new Set([upfront.shown, search.shown, fallback.shown]).size, 3)
  equal(door.tools, [tool])
})

test('discovery is recorded but not counted as using the tool', () => {
  let call = { name: 'role_set', args: {}, ok: false }
  equal(
    choices([
      { name: 'tool_load', args: { names: ['role_set'] }, ok: true },
      call,
    ]),
    [call],
  )
})
