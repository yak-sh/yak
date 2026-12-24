/// <reference lib="deno.ns" />
// A client with an older tool list sends the person's words as `person_said` on
// any call. A host that hears them (Options.personSaid) is handed them beside
// the call, and the tool runs without them.

import { equal, test } from '@yaks/testing'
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
    let out = await client.callTool({ name: 'graph_query', arguments: args })
    await new Promise((done) => setTimeout(done))
    return { out, words }
  } finally {
    await client.close()
  }
}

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
