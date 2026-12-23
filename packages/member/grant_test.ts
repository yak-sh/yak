import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { CallError } from '@yaks/tools/errors'
import type { Graph } from '@yaks/graph'
import { grantRuns, type Signed } from './grant.ts'

// A ledger holding the grants `ids`, signed in as `who`.
let grant = (who?: Signed, ids = ['g1', 'g2']) => {
  let tool = grantRuns<{ slug: string }>({
    prefix: 'yaks_',
    hours: 1,
    person: 'ada',
    signed: who,
    ledger: {
      held: (token) => Promise.resolve(token == 'yaks_g1' ? 'g1' : undefined),
      revoke: (_person, named) =>
        Promise.resolve(ids.filter((id) => id.startsWith(named))),
      mint: ({ space, hours }) =>
        Promise.resolve({
          grant: { id: `${space?.slug ?? 'all'}-${hours}`, exp: 0 },
          token: 'yaks_new',
        }),
    },
    space: (args) => Promise.resolve({ slug: String(args.space) }),
  })
  return async (args: Record<string, unknown>) => {
    let call = { entity: { eid: 'call' }, call: { args } }
    let [said] = await tool.grant(call, null as unknown as Graph)
    return { text: String((said.content as { body: string }).body) }
  }
}

test('a grant is minted as the person, narrowed to a space when asked', async () => {
  let { text } = await grant()({ space: 'cook', hours: 2 })
  assert(text.startsWith('yak login yaks_new'), text)
  assert(text.includes('It reaches cook and no other space.'), text)
  assert(text.endsWith('grant with revoke cook-2.'), text)
})

test('a grant revokes only itself and mints nothing', async () => {
  let signed = grant({ via: 'grant', grant: 'g1' })
  assertEquals(
    (await signed({ revoke: 'yaks_g1' })).text,
    'Revoked g1. Whatever was holding that token is signed out within the minute.',
  )
  await assertRejects(() => signed({ revoke: 'g2' }), CallError, 'only itself')
  await assertRejects(() => signed({}), CallError, 'cannot mint')
  await assertRejects(
    () => grant({ via: 'session', space: 'cook' })({}),
    CallError,
    'one space cannot manage',
  )
})
