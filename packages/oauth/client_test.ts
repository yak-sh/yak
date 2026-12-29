// The authorization-code client against a scripted token endpoint: the link it
// builds, the exchange it makes, what it keeps, and when it refreshes.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { fromBase64, toBase64 } from '@yaks/fp'
import {
  type AuthorizationStore,
  claims,
  client,
  OAuthError,
  pkce,
  type Provider,
  type Tokens,
} from './mod.ts'

let PROVIDER: Provider = {
  authorize: 'https://auth.example/authorize',
  token: 'https://auth.example/token',
  scopes: ['calendar', 'email'],
  params: { access_type: 'offline', state: 'forged' },
  client: { id: 'app id', secret: 's3cret' },
}
let REDIRECT = 'https://yourname.yaks.app/_yaks/connections/back'

// A store that serializes updates, as the vault-backed one does.
let memory = (seed?: Tokens) => {
  let held = new Map<string, Tokens>(seed ? [['k', seed]] : [])
  let turn: Promise<unknown> = Promise.resolve()
  let store: AuthorizationStore<Tokens> = {
    read: (key) =>
      Promise.resolve(held.has(key) ? { ...held.get(key) } : undefined),
    update: (key, fn) => {
      let run = turn.then(async () => {
        let record = { ...held.get(key) }
        try {
          return await fn(record)
        } finally {
          held.set(key, JSON.parse(JSON.stringify(record)))
        }
      })
      turn = run.catch(() => {})
      return run
    },
  }
  return { store, held }
}

// A token endpoint that answers each request with the next scripted reply,
// behind fetch as Workers gives it: the `error` redirect mode is refused
// outright, and a 3xx is followed to the next reply unless the mode is
// `manual`. The answer is as little of a Response as the client reads (ok,
// status, json): a web Response or Headers would cost the first test that
// builds one the process's whole fetch warm-up, which is not the client's time.
let endpoint = (...replies: [number, unknown][]) => {
  let seen: {
    headers: Record<string, string>
    body: URLSearchParams
    text: string
  }[] = []
  let fetch = (_: RequestInfo | URL, init?: RequestInit) => {
    if (init?.redirect == 'error') {
      return Promise.reject(new TypeError('Invalid redirect value'))
    }
    let answer = (): [number, unknown] => {
      seen.push({
        headers: Object.fromEntries(new Headers(init?.headers)),
        body: new URLSearchParams(String(init?.body)),
        text: String(init?.body),
      })
      let [status, body] = replies.shift() ?? [500, {}]
      let moved = status >= 300 && status < 400 && init?.redirect != 'manual'
      return moved ? answer() : [status, body]
    }
    let [status, body] = answer()
    let ok = status >= 200 && status < 300
    return Promise.resolve({ ok, status, json: () => Promise.resolve(body) })
  }
  return { fetch: fetch as unknown as typeof globalThis.fetch, seen }
}

let setup = (
  seed?: Tokens,
  replies: [number, unknown][] = [],
  provider = PROVIDER,
  at = 1_000_000,
) => {
  let m = memory(seed)
  let e = endpoint(...replies)
  let c = client(provider, {
    store: m.store,
    key: 'k',
    redirect: REDIRECT,
    fetch: e.fetch,
    now: () => at,
  })
  return { c, ...m, ...e }
}

// Web Crypto's first digest and the first URL a process parses pay for
// starting those up (up to about 10ms cold), which would land on whichever test
// calls `begin` first. They are paid here, as the module loads, so each test's
// time is its own.
await pkce()
new URL('https://warm.example/?a=b').searchParams.set('c', 'd')

let s256 = async (verifier: string) =>
  btoa(String.fromCharCode(
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    ),
  )).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

test('begin: the link carries the flow, and data cannot replace its state', async () => {
  let { c } = setup()
  let { url, attempt } = await c.begin()
  let link = new URL(url)
  assertEquals(link.origin + link.pathname, PROVIDER.authorize)
  assertEquals(Object.fromEntries(link.searchParams), {
    access_type: 'offline',
    response_type: 'code',
    client_id: 'app id',
    redirect_uri: REDIRECT,
    state: attempt.state,
    code_challenge: await s256(attempt.verifier),
    code_challenge_method: 'S256',
    scope: 'calendar email',
  })
})

test("begin: the scopes asked for replace the provider's own", async () => {
  let { url } = await setup().c.begin(['one'])
  assertEquals(new URL(url).searchParams.get('scope'), 'one')
})

test('complete: exchanges the code with the verifier and keeps the grant', async () => {
  let { c, held, seen } = setup(undefined, [[200, {
    access_token: 'A1',
    token_type: 'Bearer',
    refresh_token: 'R1',
    expires_in: 3600,
    scope: 'calendar',
  }]])
  let { attempt } = await c.begin()
  await c.complete(attempt, `${REDIRECT}?code=C&state=${attempt.state}`)
  let { headers, body } = seen[0]
  assertEquals(headers.authorization, `Basic ${btoa('app+id:s3cret')}`)
  assertEquals(Object.fromEntries(body), {
    grant_type: 'authorization_code',
    code: 'C',
    redirect_uri: REDIRECT,
    code_verifier: attempt.verifier,
  })
  assertEquals(held.get('k'), {
    access_token: 'A1',
    token_type: 'Bearer',
    refresh_token: 'R1',
    expires_at: 1_000_000 + 3_600_000,
    scope: 'calendar',
  })
})

test("complete: keeps the account the provider's answer names", async () => {
  let { c, held } = setup(undefined, [[200, {
    access_token: 'A1',
    guild: { id: '81384788765712384', name: 'Yak Barn' },
  }]], { ...PROVIDER, account: 'guild.id' })
  let { attempt } = await c.begin()
  await c.complete(
    attempt,
    `${REDIRECT}?code=C&state=${attempt.state}&guild_id=81384788765712384`,
  )
  assertEquals(held.get('k')?.account, '81384788765712384')
})

test('complete: a mismatched, refused, doubled or late return makes no request', async () => {
  let { c, seen } = setup()
  let { attempt } = await c.begin()
  let back = (q: string) => `${REDIRECT}?${q}`
  for (
    let [pending, url, code] of [
      [attempt, back('code=C&state=other'), 'state'],
      [
        attempt,
        back(`error=access_denied&state=${attempt.state}`),
        'access_denied',
      ],
      [attempt, back(`code=C&code=D&state=${attempt.state}`), 'code'],
      [
        { ...attempt, until: 0 },
        back(`code=C&state=${attempt.state}`),
        'expired',
      ],
    ] as const
  ) {
    let e = await assertRejects(() => c.complete(pending, url), OAuthError)
    assertEquals(e.code, code)
  }
  assertEquals(seen.length, 0)
})

test('complete: an invalid return never exposes its contents', async () => {
  let { c } = setup()
  let { attempt } = await c.begin()
  let error = await assertRejects(
    () => c.complete(attempt, 'private-code'),
    OAuthError,
  )
  assertEquals(error.code, 'callback')
  assertEquals(error.message.includes('private-code'), false)
})

test('complete: a token endpoint that redirects is refused, and the code goes nowhere else', async () => {
  let { c, held, seen } = setup(undefined, [[302, {}], [200, {
    access_token: 'A1',
  }]])
  let { attempt } = await c.begin()
  let e = await assertRejects(
    () => c.complete(attempt, `${REDIRECT}?code=C&state=${attempt.state}`),
    OAuthError,
  )
  assertEquals(e.code, 'http_302')
  assertEquals(seen.length, 1)
  assertEquals(held.get('k')?.access_token, undefined)
})

test('token: a fresh token needs no request; a stale one refreshes once, keeping the refresh token', async () => {
  let fresh = setup({ access_token: 'A1', expires_at: 1_000_000 + 120_000 })
  assertEquals(await fresh.c.token(), 'A1')
  assertEquals(fresh.seen.length, 0)

  let stale = setup(
    { access_token: 'A1', refresh_token: 'R1', expires_at: 1_000_000 + 30_000 },
    [[200, { access_token: 'A2', expires_in: 3600 }]],
  )
  assertEquals(await Promise.all([stale.c.token(), stale.c.token()]), [
    'A2',
    'A2',
  ])
  assertEquals(stale.seen.length, 1)
  assertEquals(Object.fromEntries(stale.seen[0].body), {
    grant_type: 'refresh_token',
    refresh_token: 'R1',
  })
  assertEquals(stale.held.get('k')?.refresh_token, 'R1')
  assertEquals(await setup().c.token(), undefined)
})

test('a provider may exchange a code as form and refresh as JSON', async () => {
  let { c, seen } = setup(undefined, [
    [200, { access_token: 'A1', refresh_token: 'R1' }],
    [200, { access_token: 'A2', refresh_token: 'R2' }],
  ], { ...PROVIDER, client: { id: 'public' }, refreshEncoding: 'json' })
  let { attempt } = await c.begin()
  await c.complete(attempt, `${REDIRECT}?code=C&state=${attempt.state}`)
  assertEquals(
    seen[0].headers['content-type'],
    'application/x-www-form-urlencoded',
  )
  assertEquals(seen[0].body.get('client_id'), 'public')
  assertEquals(await c.refresh('A1'), 'A2')
  assertEquals(seen[1].headers['content-type'], 'application/json')
  assertEquals(JSON.parse(seen[1].text), {
    grant_type: 'refresh_token',
    refresh_token: 'R1',
    client_id: 'public',
  })
})

test('refresh: after a refusal, unless another caller already replaced the token', async () => {
  let { c, seen } = setup(
    { access_token: 'A1', refresh_token: 'R1' },
    [[200, { access_token: 'A2', refresh_token: 'R2' }]],
  )
  assertEquals(await c.refresh('A1'), 'A2')
  assertEquals(await c.refresh('A1'), 'A2')
  assertEquals(seen.length, 1)
})

test('the provider refusing, by status or by an error field, is its code', async () => {
  for (
    let [reply, code] of [
      [[400, { error: 'invalid_grant' }], 'invalid_grant'],
      [[200, { error: 'bad_verification_code' }], 'bad_verification_code'],
      [[502, 'oops'], 'http_502'],
    ] as const
  ) {
    let { c } = setup({ access_token: 'A1', refresh_token: 'R1' }, [[...reply]])
    let e = await assertRejects(() => c.refresh('A1'), OAuthError)
    assertEquals(e.code, code)
  }
  let dead = setup({ access_token: 'A1', expires_at: 0 })
  assertEquals(
    (await assertRejects(() => dead.c.token(), OAuthError)).code,
    'expired',
  )
})

test('a provider answering a key: its own link, a JSON exchange, the key kept for good', async () => {
  let { c, held, seen } = setup(undefined, [[200, { key: 'sk-1' }]], {
    authorize: 'https://openrouter.ai/auth',
    token: 'https://openrouter.ai/api/v1/auth/keys',
    answers: 'key',
  })
  let { url, attempt } = await c.begin()
  assertEquals(Object.fromEntries(new URL(url).searchParams), {
    callback_url: `${REDIRECT}?state=${attempt.state}`,
    code_challenge: await s256(attempt.verifier),
    code_challenge_method: 'S256',
  })
  await c.complete(attempt, `${REDIRECT}?state=${attempt.state}&code=C`)
  assertEquals(seen[0].headers['content-type'], 'application/json')
  assertEquals(JSON.parse(seen[0].text), {
    code: 'C',
    code_verifier: attempt.verifier,
    code_challenge_method: 'S256',
  })
  assertEquals(held.get('k')?.expires_at, undefined)
  assertEquals(await c.token(), 'sk-1')
})

test('a resource (RFC 8707) rides the link and every exchange', async () => {
  let resource = 'https://mcp.example/mcp'
  let { c, seen } = setup(
    { access_token: 'A1', refresh_token: 'R1' },
    [[200, { access_token: 'A2' }]],
    { ...PROVIDER, resource },
  )
  let { url } = await c.begin()
  assertEquals(new URL(url).searchParams.get('resource'), resource)
  await c.refresh('A1')
  assertEquals(seen[0].body.get('resource'), resource)
})

test('an issuer (RFC 9207): a return naming another, or none, makes no request', async () => {
  let { c, seen } = setup(undefined, [], {
    ...PROVIDER,
    issuer: 'https://auth.example',
  })
  let { attempt } = await c.begin()
  for (let iss of ['&iss=https://evil.example', '']) {
    let back = `${REDIRECT}?code=C&state=${attempt.state}${iss}`
    let e = await assertRejects(() => c.complete(attempt, back), OAuthError)
    assertEquals(e.code, 'issuer')
  }
  assertEquals(seen.length, 0)
})

test('client credentials: in the body for post, the id alone for a public client', async () => {
  let cases: [Provider, Record<string, string>][] = [
    [{ ...PROVIDER, auth: 'post' }, {
      client_id: 'app id',
      client_secret: 's3cret',
    }],
    [{ ...PROVIDER, client: { id: 'app id' } }, { client_id: 'app id' }],
  ]
  for (let [provider, sent] of cases) {
    let { c, seen } = setup(
      { access_token: 'A1', refresh_token: 'R1' },
      [[200, { access_token: 'A2' }]],
      provider,
    )
    await c.refresh('A1')
    assert(!('authorization' in seen[0].headers))
    assertEquals(Object.fromEntries(seen[0].body), {
      grant_type: 'refresh_token',
      refresh_token: 'R1',
      ...sent,
    })
  }
})

test('a client keeping a key signs its own secret for the audience, verifiable by its public half', async () => {
  let pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  ) as CryptoKeyPair
  let pem = toBase64(
    new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
  )
  let { c, seen } = setup(
    { access_token: 'A1', refresh_token: 'R1' },
    [[200, { access_token: 'A2' }]],
    {
      ...PROVIDER,
      auth: 'post',
      audience: 'https://id.example',
      client: { id: 'app id', key: { id: 'K1', issuer: 'TEAM', pem } },
    },
  )
  await c.refresh('A1')
  let jwt = seen[0].body.get('client_secret')!
  assertEquals(claims(jwt), {
    iss: 'TEAM',
    sub: 'app id',
    aud: 'https://id.example',
    iat: 1000,
    exp: 1300,
  })
  let [head, body, sig] = jwt.split('.')
  assertEquals(claims(`.${head}.`).kid, 'K1')
  assert(
    await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.publicKey,
      fromBase64(sig.replaceAll('-', '+').replaceAll('_', '/')),
      new TextEncoder().encode(`${head}.${body}`),
    ),
  )
})

test('a provider that is down is asked once, is no refusal of the grant, and is counted without its values', async () => {
  for (let status of [429, 503]) {
    let asked = 0
    let heard: { service: string; kind: string }[] = []
    let held: Tokens = { access_token: 'A1', refresh_token: 'R1' }
    let c = client({
      authorize: 'https://id.test/authorize',
      token: 'https://id.test/token?tenant=private',
      client: { id: 'us', secret: 'shh' },
    }, {
      store: {
        read: () => Promise.resolve(held),
        update: (_, fn) => fn(held),
      },
      key: 'k',
      redirect: 'https://app.test/back',
      observe: (e) => void heard.push(e),
      fetch: () => {
        asked++
        return Promise.resolve(
          Response.json({ error: 'temporarily_unavailable' }, { status }),
        )
      },
    })
    let e = await assertRejects(() => c.refresh('A1'), OAuthError)
    assertEquals([e.code, asked, held.refresh_token], [
      `http_${status}`,
      1,
      'R1',
    ])
    assertEquals(e.counted, status == 503 ? true : undefined)
    assertEquals(heard.map((h) => [h.service, h.kind]), [
      ['id.test', status == 503 ? 'attempt-failed' : 'answered'],
    ])
    assertEquals(/R1|A1|shh|private/.test(JSON.stringify(heard)), false)
  }
})

test('a sign-in address that is a script begins nothing', async () => {
  let { store } = memory()
  let c = client({ ...PROVIDER, authorize: 'javascript:alert(1)//' }, {
    store,
    key: 'k',
    redirect: REDIRECT,
  })
  await assertRejects(() => c.begin(), OAuthError, 'no web address')
})
