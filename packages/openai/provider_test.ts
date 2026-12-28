// The provider a config names signs in as the harness lends it: an API key
// from its settings, else the person's ChatGPT grant, refreshed through the
// connection; and generates images into the store it was lent.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { Refused } from '@yaks/graph/errors'
import { type Lent, listPrice, ModelError, modelReads } from '@yaks/model'
import { CODEX, OPENAI } from './credential.ts'
import {
  configuredImages,
  hosts,
  type Options,
  providers,
  signedIn,
} from './provider.ts'

let token = (account: string) =>
  'header.' + btoa(JSON.stringify({
    'https://api.openai.com/auth': { chatgpt_account_id: account },
  })).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') + '.sig'

let store: Lent['store'] = () => Promise.reject(new Error('unused'))
let lent = (over: Partial<Lent> = {}): Lent => ({
  fetch: () => Promise.reject(new Error('unused')),
  key: () => Promise.resolve(undefined),
  refresh: () => Promise.resolve(undefined),
  store,
  env: () => undefined,
  ...over,
})

test('codex signs in with the selected Codex login only, even with API credentials configured', async () => {
  let access = token('seat')
  let requests: Request[] = []
  let authMode = 'chatgpt'
  let route = providers(
    lent({
      env: () => 'api-key',
      key: () => Promise.reject(new Error('Unexpected fallback sign-in')),
      refresh: () => Promise.reject(new Error('Unexpected fallback refresh')),
      accountFile: (dir, file) => {
        assertEquals([dir, file], ['/home/codex', 'auth.json'])
        return Promise.resolve(JSON.stringify({
          auth_mode: authMode,
          tokens: { access_token: access, account_id: 'seat' },
        }))
      },
      fetch: (input, init) => {
        requests.push(new Request(input, init))
        return Promise.resolve(Response.json({}, { status: 401 }))
      },
    }),
    { key: 'configured-key', images: false },
  ).codex
  let ask = () =>
    route({
      account: '/home/codex',
      model: 'sol',
      items: [],
      tools: [],
    })
  await assertRejects(ask, ModelError)
  assertEquals(requests.map((r) => [r.url, r.headers.get('authorization')]), [
    [`${CODEX}/responses`, `Bearer ${access}`],
  ])
  authMode = 'apikey'
  await assertRejects(ask, ModelError, 'selected Codex login')
  assertEquals(requests.length, 1)
})

test('codex reads the pictures its models see, and sends them as pictures', async () => {
  let access = token('seat')
  let sent: string[] = []
  let { codex } = providers(
    lent({
      accountFile: () =>
        Promise.resolve(JSON.stringify({
          auth_mode: 'chatgpt',
          tokens: { access_token: access, account_id: 'seat' },
        })),
      fetch: async (input, init) => {
        sent.push(await new Request(input, init).text())
        return Response.json({}, { status: 401 })
      },
    }),
    { images: false },
  )
  let bytes = new Uint8Array([1, 2, 3])
  let reads = await modelReads(codex, 'gpt-6.3-astra')
  assert(reads['image/png'] > 526_365)
  assertEquals(
    await modelReads(codex.subscription!.model, 'gpt-6.3-astra'),
    reads,
  )
  await assertRejects(() =>
    codex({
      account: '/home/codex',
      model: 'gpt-6.3-astra',
      items: [{ kind: 'image', bytes, mediaType: 'image/png', label: 'Ad' }],
      tools: [],
    }), ModelError)
  assert(sent[0].includes('"image_url":"data:image/png;base64,AQID"'))
})

test('codex records when a cached prefix expires, as its provider row says, and unknown without one', () => {
  let { codex } = providers(
    lent({ accountFile: () => Promise.resolve(undefined) }),
    { images: false },
  )
  let reply = { id: 'r1', model: 'gpt-6-luna', items: [] }
  let expires = (retention?: number) =>
    codex.mark!(reply, { requestedAt: 0, retention }).openai
  assertEquals(expires(1800), {
    response_id: 'r1',
    cache_expires_at: '1970-01-01T00:30:00.000Z',
  })
  assertEquals(expires(), { response_id: 'r1', cache_expires_at: null })
})

test('text model metadata comes from the credential catalogue and published model limits', async () => {
  let asked: Request[] = []
  let model = providers(
    lent({
      env: (name) => name == 'OPENAI_API_KEY' ? 'own-key' : undefined,
      fetch: (input, init) => {
        let req = new Request(input, init)
        asked.push(req)
        return Promise.resolve(
          req.url == `${OPENAI}/models`
            ? Response.json({ data: [{ id: 'gpt-5-mini' }] })
            : new Response(`- 400,000 context window
- Maximum input tokens: 272,000
- 128,000 max output tokens`),
        )
      },
    }),
    { images: false },
  ).openai
  assertEquals(await model.list?.(), [{ name: 'gpt-5-mini' }])
  let info = await model.info?.('gpt-5-mini')
  assertEquals(info, {
    name: 'gpt-5-mini',
    context: 400000,
    output: 128000,
    price: listPrice('gpt-5-mini'),
  })
  assertEquals(await model.info?.('gpt-5-mini'), info)
  assertEquals(
    asked.map((req) => [req.url, req.headers.get('authorization')]),
    [
      [`${OPENAI}/models`, 'Bearer own-key'],
      [`${OPENAI}/models`, 'Bearer own-key'],
      ['https://developers.openai.com/api/docs/models/gpt-5-mini.md', null],
    ],
  )
  assertEquals(await model.info?.('unlisted-model'), undefined)
  assertEquals(asked.at(-1)?.url, `${OPENAI}/models`)
})

test('text model discovery preserves credential refusals', async () => {
  let model = providers(
    lent({
      env: (name) => name == 'OPENAI_API_KEY' ? 'key' : undefined,
      fetch: () => Promise.resolve(Response.json({}, { status: 401 })),
    }),
    { images: false },
  ).openai
  await assertRejects(() => model.info!('gpt-5-mini'), ModelError, '401')
})

test('OpenAI credential uses its grant, refreshes it, or selects an explicit API key', async () => {
  let first = token('acct-a'), next = token('acct-b')
  let asked: string[] = []
  let oauth = signedIn(lent({
    key: (integration) => {
      asked.push(integration)
      return Promise.resolve(first)
    },
    refresh: (integration, stale) => {
      asked.push(`${integration} ${stale}`)
      return Promise.resolve(next)
    },
  }))
  assertEquals(await oauth.credential(), {
    token: first,
    account: 'acct-a',
    base: CODEX,
  })
  assertEquals(await oauth.refresh({ token: first, base: CODEX }), {
    token: next,
    account: 'acct-b',
    base: CODEX,
  })
  assertEquals(asked, ['openai', `openai ${first}`])
  let key = signedIn(lent({
    env: (name) => name == 'OPENAI_API_KEY' ? 'key' : undefined,
  }))
  assertEquals(await key.credential(), { token: 'key', base: OPENAI })
  assertEquals(await signedIn(lent(), 'own').credential(), {
    token: 'own',
    base: OPENAI,
  })
})

test('missing OpenAI sign-ins are refusals', async () => {
  let auth = signedIn(lent())
  await assertRejects(
    auth.credential,
    Refused,
    'Authorize OpenAI or set OPENAI_API_KEY',
  )
  await assertRejects(
    () => auth.refresh({ token: 'stale', base: CODEX }),
    Refused,
    'Authorize OpenAI again',
  )
})

test('a configured-only model never uses another key when its credential is missing', async () => {
  let requests = 0, grants = 0
  let model = providers(
    lent({
      env: (name) => name == 'OPENAI_API_KEY' ? 'other-project' : undefined,
      key: () => {
        grants++
        return Promise.resolve(token('acct-a'))
      },
      fetch: () => {
        requests++
        return Promise.resolve(Response.json({}, { status: 401 }))
      },
    }),
    { credentialFallback: false },
  ).openai
  let error = await assertRejects(() =>
    model({
      model: 'gpt-5-mini',
      items: [],
      tools: [],
    }), ModelError)
  assertEquals([error.code, requests, grants], ['no_credential', 0, 0])
})

test('image configuration defaults to enabled with explicit disable and override', () => {
  assertEquals(configuredImages(store, undefined, ''), { store })
  assertEquals(configuredImages(store, undefined, '1'), { store })
  assertEquals(configuredImages(store, undefined, '0'), undefined)
  assertEquals(configuredImages(store, false, '1'), undefined)
  assertEquals(configuredImages(store, { maxBytes: 9 }, '0'), {
    maxBytes: 9,
    store,
  })
  let setting = (name: string) => name == 'HARNESS_IMAGES' ? 'yes' : undefined
  assertThrows(() => providers(lent({ env: setting })), Error, 'must be 0')
  providers(lent({ env: setting }), { images: false })
})

test('a configured endpoint is opened by its own key, the lent key, or by nothing, with its headers', async () => {
  let sent = async (key: string | undefined, options: Options = {}) => {
    let seen: Request[] = []
    let model = providers(
      lent({
        key: () => Promise.resolve(key),
        fetch: (input, init) => {
          seen.push(new Request(input, init))
          return Promise.resolve(Response.json({}, { status: 400 }))
        },
      }),
      {
        base: 'https://gateway.test/openai/',
        headers: { 'cf-aig-authorization': 'Bearer aig' },
        images: false,
        web: false,
        ...options,
      },
    ).openai
    await assertRejects(() =>
      model({
        model: 'gpt-x',
        items: [{ kind: 'user', text: 'hi' }],
        tools: [],
      })
    )
    return seen.map((r) => [
      r.url,
      r.headers.get('authorization'),
      r.headers.get('cf-aig-authorization'),
    ])
  }
  let at = 'https://gateway.test/openai/responses'
  assertEquals(await sent('sentinel'), [[at, 'Bearer sentinel', 'Bearer aig']])
  assertEquals(await sent(undefined), [[at, null, 'Bearer aig']])
  assertEquals(await sent('lent', { key: 'own' }), [[
    at,
    'Bearer own',
    'Bearer aig',
  ]])
  let gateway = { account: 'acct', id: 'gw', token: 'stored' }
  assertEquals(await sent(undefined, { base: undefined, gateway }), [[
    'https://gateway.ai.cloudflare.com/v1/acct/gw/openai/responses',
    null,
    'Bearer stored',
  ]])
})

test('OpenAI keeps replies to anchor on, and marks when their prefix expires, where it is reached on a key, never through Codex or another endpoint', async () => {
  let mark = { openai: { response_id: 'r1' } }
  let reply = { id: 'r1', model: 'gpt-x', items: [] }
  let sent = async (
    over: Partial<Lent>,
    options: Options = {},
    name = 'gpt-x',
  ) => {
    let bodies: Record<string, unknown>[] = []
    let model = providers(
      lent({
        fetch: (_input, init) => {
          bodies.push(JSON.parse(String(init?.body)))
          return Promise.resolve(Response.json({}, { status: 400 }))
        },
        ...over,
      }),
      { images: false, web: false, ...options },
    ).openai
    await assertRejects(() =>
      model({
        model: 'gpt-x',
        items: [{ kind: 'user', text: 'hi' }],
        tools: [],
        anchor: model.anchor!(mark),
      })
    )
    return [
      model.anchor!(mark),
      bodies[0].store,
      bodies[0].previous_response_id,
      model.mark!({ ...reply, model: name }, { requestedAt: 0 }).openai
        .cache_expires_at,
    ]
  }
  let expires = '1970-01-01T01:00:00.000Z'
  let keyed = (name: string) => name == 'OPENAI_API_KEY' ? 'sk' : undefined
  assertEquals(await sent({ env: keyed }), ['r1', true, 'r1', expires])
  assertEquals(await sent({ env: keyed }, {}, 'gpt-6.2-sol'), [
    'r1',
    true,
    'r1',
    '1970-01-01T00:30:00.000Z',
  ])
  assertEquals(await sent({ env: keyed }, {}, 'gpt-5.5'), [
    'r1',
    true,
    'r1',
    '1970-01-02T00:00:00.000Z',
  ])
  assertEquals(await sent({}, { key: 'own' }), ['r1', true, 'r1', expires])
  assertEquals(
    await sent({}, { key: 'own', store: false }),
    [undefined, false, undefined, null],
  )
  assertEquals(
    await sent({}, { key: 'own', gateway: { account: 'a', id: 'g' } }),
    ['r1', true, 'r1', expires],
  )
  assertEquals(
    await sent({ key: () => Promise.resolve(token('acct')) }),
    [undefined, false, undefined, null],
  )
  assertEquals(
    await sent({ env: keyed }, { base: 'https://elsewhere.test/v1' }),
    [undefined, false, undefined, null],
  )
})

test('a credential lent the provider goes only to the endpoint it aims at', () => {
  assertEquals(hosts(), ['api.openai.com'])
  assertEquals(hosts({ base: 'https://gateway.test/openai' }), ['gateway.test'])
  assertEquals(hosts({ gateway: { account: 'a', id: 'g' } }), [
    'gateway.ai.cloudflare.com',
  ])
})
