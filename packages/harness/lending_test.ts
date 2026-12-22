// Every lender of this machine's providers lends the account a CLI signs in
// with: a step another host forwards (routes.ts) signs in as one a session here
// takes, with an offered account, and never with the operator's own login.
import { equal, test } from '@yaks/testing'
import { accountEid, ModelError } from '@yaks/model'
import { identityEid } from '@yaks/graph/identity'
import { compose } from '@yaks/cli/host'
import { secretEid } from '@yaks/secrets'
import { configured, lending } from './providers.ts'
import { hosted } from './store.ts'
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

let tokens = await (async () => {
  let h = await harness()
  try {
    let claude = identityEid('provider', ['claude'])
    let connection = secretEid('seat')
    await h.g.apply([
      { entity: { eid: claude }, provider: { name: 'claude' } },
      { entity: { eid: connection }, secret: { name: 'seat' } },
      {
        entity: { eid: accountEid('/u/seat') },
        account: { home: '/u/seat', provider: claude, token: connection },
      },
      {
        entity: { eid: accountEid('/u/.claude') },
        account: { home: '/u/.claude', provider: claude },
      },
    ], { trusted: true })
    await h.vault.seal(connection, { handle: 'h', value: 'kept' })
    let { accountToken } = lending(h, signin, fetch, env)
    return [await accountToken!('/u/seat'), await accountToken!('/u/.claude')]
  } finally {
    await h.close()
  }
})()

test("an account's token is lent from the vault, and none for an account without one", () => {
  equal(tokens, ['kept', undefined])
})

let secret = 'TEST_PROVIDER_KEY'
let providerHost = await compose({
  db: ':memory:',
  plugins: ['@yaks/kernel', {
    use: '@yaks/openai',
    with: { key: { secret }, credentialFallback: false },
  }],
}, ['graph'])

test('a harness provider signs each request with the current vault option', async () => {
  try {
    let h = hosted(providerHost)
    let sent: (string | null)[] = []
    let response = {
      type: 'response.completed',
      response: { id: 'reply', model: 'gpt-6-astra', status: 'completed' },
    }
    let http: typeof fetch = (_input, init) => {
      sent.push(new Headers(init?.headers).get('authorization'))
      return Promise.resolve(
        new Response(`data: ${JSON.stringify(response)}\n\n`, {
          headers: { 'content-type': 'text/event-stream' },
        }),
      )
    }
    let { openai } = await configured(h.plugins, lending(h, signin, http, env))
    for (let value of ['first-key', 'rotated-key']) {
      await h.vault.seal(secretEid(secret), { handle: 'test-handle', value })
      await openai({ model: 'gpt-6-astra', items: [], tools: [] })
    }
    equal(sent, ['Bearer first-key', 'Bearer rotated-key'])
  } finally {
    await providerHost.close()
  }
})
