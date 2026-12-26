import { equal, test } from '@yaks/testing'
import {
  choices,
  offeredNames,
  offering,
  rehearse,
  sit,
} from './feature-run.ts'

import { featureOf } from './feature.ts'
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

test('the Operator must use the tool, not just load it from its catalogue', async () => {
  let opening = {
    instructions: 'Operator persona',
    tools: [{ name: 'tool_load', description: 'Load tools', parameters: {} }],
    context: ['Tools you can load with tool_load:\n- role_set: Define a role'],
  }
  let discovery = { name: 'tool_load', args: { names: ['role_set'] }, ok: true }
  let actions = [discovery, { name: 'role_set', args: {}, ok: false }]
  let kept = new Map()
  let sat = await sit({
    door: {
      kind: 'operator',
      run: ({ chosen }) => {
        equal(chosen([discovery]), false)
        equal(chosen(actions), true)
        return Promise.resolve({
          opening,
          actions,
          reply: '',
          requests: 1,
          usage: { input_tokens: 120, output_tokens: 12 },
          steps: [],
        })
      },
    },
    ask: {
      say: 'Only the finance team can see salary rows.',
      needs: ['tool:role_set'],
    },
    features: [featureOf('tool:role_set')],
    provider: 'test',
    name: 'fixture',
    model: () => Promise.reject('not called'),
    keep: (key, offer) => kept.set(key, offer),
  })
  equal(sat.reached, ['tool:role_set'])
  equal(choices(sat.actions, 'operator'), actions)
  equal(sat.usage, { input_tokens: 120, output_tokens: 12 })
  equal(kept.get(sat.shown), opening)
  equal(offeredNames(opening), ['tool_load', 'role_set'])
})

test('the rehearsal passes read arguments and context through without sending writes', () => {
  let calls: unknown[] = []
  let run = (args: { path: string }, context?: { session: string }) => {
    calls.push([args, context])
    return 'read result'
  }
  let args = { path: 'files' }
  let context = { session: 'a' }
  equal(
    rehearse({ name: 'guide', readOnly: true, run })(args, context),
    'read result',
  )
  equal(rehearse({ name: 'app_files', run })(args, context), 'Done.')
  equal(calls, [[args, context]])
})
