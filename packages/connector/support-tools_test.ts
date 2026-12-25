import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import type { VocabDoc } from '@yaks/vocab'
import { listingOf } from './listings.ts'
import { runs, type Supporting } from './support-tools.ts'
import { callNow } from './tool-by-name.ts'
import document from './vocab/support-tools.vocab.json' with { type: 'json' }

let about = async (names: string[]) => {
  let tools = loadTools(
    [document as VocabDoc],
    runs({}, {
      reach: {
        support: {
          person: 'ada',
          directory: { known: () => Promise.resolve(undefined) },
          what: () => ['What this is.'],
          stranger: () => 'Sign in.',
          standing: () => Promise.resolve('## ada/runs Commands: add_jog'),
          roster: { version: 'abcd1234', names },
        } as unknown as Supporting['support'],
      },
    }),
  )
  let [answer] = await tools.find((t) => t.name == 'about')!.run({
    entity: { eid: '$about' },
    call: { args: {} },
  }, {} as Graph)
  return (answer.content as { body: string }).body
}

await about(['about'])

test('about says the roster and what is here, and command where it is listed', async () => {
  let listed = await about(['about', 'command'])
  for (
    let said of ['roster abcd1234', 'Commands: add_jog', callNow(['command'])!]
  ) {
    equal(listed.includes(said), true, said)
  }
  // A directory listing's address omits `command`, so nothing says to call it.
  equal(listingOf('/mcp/claude').omits?.test('command'), true)
  equal((await about(['about'])).includes(callNow(['command'])!), false)
})
