import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { held } from './connector-grants.ts'

// Whether a token's grant stands, by what the directory holds of the grant and
// of its person, and the agent its row names.
let standing = (person: boolean, row: Bundle | null) =>
  held(
    {
      credential: () =>
        Promise.resolve({ owner: null, present: person, row } as never),
    },
    'g1',
    'person',
  )

let grant = (g: Record<string, unknown>) =>
  ({ entity: { eid: 'g' }, oauth_grant: { id: 'g1', ...g } }) as Bundle

test("a token's grant stands until its row is cancelled or its person goes", async () => {
  let row = grant({})
  equal(
    await Promise.all([
      standing(true, row),
      standing(true, null),
      standing(true, { ...row, cancelled: {} }),
      standing(false, row),
    ]),
    [{}, {}, null, null],
  )
})

test("a token's grant names its agent as the person's connections do", async () => {
  equal(
    await Promise.all([
      standing(
        true,
        grant({ redirect: 'https://claude.ai/api/mcp/auth_callback' }),
      ),
      standing(true, grant({ redirect: 'https://chatgpt.com/cb', name: null })),
      standing(
        true,
        grant({ redirect: 'http://localhost:3000/cb', name: 'claude-code' }),
      ),
      standing(
        true,
        grant({ redirect: 'https://example.com/cb', name: 'Zed' }),
      ),
    ]),
    [
      { agent: 'Claude' },
      { agent: 'ChatGPT' },
      { agent: 'Claude Code' },
      { agent: 'Zed' },
    ],
  )
})
