// Every lender of this machine's providers lends the account a CLI signs in
// with: a step another host forwards (routes.ts) signs in as one a session here
// takes, with an offered account, and never with the operator's own login.
import { equal, test } from '@yaks/testing'
import { accountEid, ModelError } from '@yaks/model'
import { identityEid } from '@yaks/graph/identity'
import { lending } from './providers.ts'
import { harness } from './testing.ts'

let signin = {
  key: () => Promise.resolve(undefined),
  refresh: () => Promise.resolve(undefined),
}
let env = (name: string) => name == 'HOME' ? '/u' : undefined

// What a Claude step signs in with, on a machine whose accounts are `homes`,
// each offered or withdrawn.
let signedIn = async (homes: Record<string, boolean>) => {
  let h = await harness()
  try {
    let claude = identityEid('provider', ['claude'])
    await h.g.apply([
      {
        entity: { eid: claude },
        provider: { name: 'claude', transport: 'process' },
      },
      ...Object.entries(homes).map(([home, offered]) => ({
        entity: { eid: accountEid(home) },
        account: { home, provider: claude, offered },
      })),
    ], { trusted: true })
    let lent = lending(h, signin, fetch, env)
    return await lent.signIn!('claude').catch((e) => (e as ModelError).code)
  } finally {
    await h.close()
  }
}

let cases = await Promise.all([
  signedIn({ '/u/.claude': false, '/u/.claude-teams': true }),
  signedIn({ '/u/.claude': false }),
])

test('a lent step signs in with an offered account, not the withdrawn login', () => {
  equal(cases, ['/u/.claude-teams', 'limit'])
})
