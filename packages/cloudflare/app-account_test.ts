import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { appAccount, relayAppAccount } from './app-account.ts'

let origin = 'https://app-account.invalid'
let namespace = 'staging-apps'
let scripts = '/workers/dispatch/namespaces/'

test('the app account cannot reach another namespace or the account’s other APIs', async () => {
  for (
    let target of [
      origin + scripts + 'live-apps/scripts/app',
      origin + scripts + namespace + '/scripts/../../other',
      'https://other.example' + scripts + namespace + '/scripts/app',
      origin + '/workers/scripts',
      origin + '/d1/database-backups',
    ]
  ) {
    let r = await relayAppAccount(
      { CF_ACCOUNT: 'acct' },
      'credential',
      namespace,
      new Request(target),
      () => {
        throw Error('the out-of-scope request reached Cloudflare')
      },
    )
    equal(r.status, 403)
  }
})

test('the relay replaces caller authorization and removes reflected account credentials', async () => {
  let r = await relayAppAccount(
    { CF_ACCOUNT: 'acct' },
    'credential',
    namespace,
    new Request(origin + '/d1/database?name=app', {
      headers: { authorization: 'Bearer caller' },
    }),
    (input) => {
      let request = input as Request
      equal(request.headers.get('authorization'), 'Bearer credential')
      equal(new URL(request.url).searchParams.get('name'), 'app')
      return Promise.resolve(
        new Response('the credential is denied', {
          status: 403,
          headers: { authorization: 'Bearer credential' },
        }),
      )
    },
  )
  equal(r.headers.get('authorization'), null)
  equal(await r.text(), 'the [redacted] is denied')
})

test('the relay returns an error when the account API redirects', async () => {
  let r = await relayAppAccount(
    { CF_ACCOUNT: 'acct' },
    'credential',
    namespace,
    new Request(origin + '/r2/buckets'),
    (input) => {
      equal((input as Request).redirect, 'manual')
      return Promise.resolve(Response.redirect('https://other.example', 307))
    },
  )
  equal(r.status, 502)
  equal(r.headers.get('location'), null)
})

// Workers RPC refuses a Request carrying a signal (bug af641817). Deno gives
// every Request one, so what shows it was left off is that it never fires.
test('a relayed request leaves its signal behind, and its caller can still stop waiting', async () => {
  let stop = new AbortController(), relayed: Request[] = []
  let asked = appAccount(
    { CF_ACCOUNT: 'acct' },
    undefined,
    {
      appAccount: (request) => {
        relayed.push(request)
        return new Promise(() => {})
      },
    },
    '/d1/database',
    { signal: stop.signal },
  )
  stop.abort(new Error('the caller left'))
  await assertRejects(() => asked, Error, 'the caller left')
  equal(relayed.map((request) => request.signal.aborted), [false])
})
