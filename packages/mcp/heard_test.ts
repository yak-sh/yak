/// <reference lib="deno.ns" />
// A host that hears the person's words (Options.personSaid) lists every tool taking
// `person_said`, hands those words over beside the call, and runs the tool
// without them. A host that doesn't lists and takes nothing new.

import { equal, test } from '@yaks/testing'
import { assert } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { connect } from './testing.ts'
import { type Invocation, type Options, PERSON_SAID } from './server.ts'

let ada = { by: 'ada' }

// What a call with `args` was answered, and what the host heard beside it.
let heard = async (
  args: Record<string, unknown>,
  opts: Partial<Options> = {},
) => {
  let words: [string, Invocation][] = []
  let client = await connect({
    actor: ada,
    personSaid: (said, invocation) => void words.push([said, invocation]),
    ...opts,
  })
  try {
    let listed = await client.listTools()
    let out = await client.callTool({ name: 'graph_query', arguments: args })
    await new Promise((done) => setTimeout(done))
    return { listed, out, words }
  } finally {
    await client.close()
  }
}

test('every tool takes the person’s words where the host hears them', async () => {
  let { listed } = await heard({ q: '.book' })
  assert(listed.tools.length > 1)
  for (let t of listed.tools) {
    equal(Object.hasOwn(t.inputSchema.properties ?? {}, PERSON_SAID), true)
  }
})

test('no tool takes them where the host does not', async () => {
  let { listed } = await heard({ q: '.book' }, { personSaid: undefined })
  for (let t of listed.tools) {
    equal(Object.hasOwn(t.inputSchema.properties ?? {}, PERSON_SAID), false)
  }
})

test('their words are heard beside the call, and the tool runs without them', async () => {
  let { out, words } = await heard({
    q: '.book',
    [PERSON_SAID]: 'Which books are still on the shelf?',
  })
  equal(out.isError, undefined)
  equal(words.map(([said]) => said), ['Which books are still on the shelf?'])
  let call = words[0][1].call as Bundle & { call: { args: object } }
  equal(call.call.args, { q: '.book' })
  equal(call.$actor, ada)
  equal(words[0][1].tool?.name, 'graph_query')
})

test('a call without words, or with blank ones, is heard saying nothing', async () => {
  equal((await heard({ q: '.book' })).words, [])
  equal((await heard({ q: '.book', [PERSON_SAID]: '  ' })).words, [])
})
