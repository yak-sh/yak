// An app's own MCP door (app-mcp.ts): a stranger the app opened a command to
// reaches it from an assistant, and nothing else of the app.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from '@std/assert'
import { addressOf } from '@yaks/blob'
import { parseTools } from '@yaks/tools/declared'
import * as apps from './apps.ts'
import { releaseOf } from './directory.ts'
import { keepDeclaration } from './declaration.ts'
import { appAt } from '@yaks/connector/app-mcp-door'
import type { Dispatch } from '@yaks/store/door'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as, SECRET } from '../../packages/identity/testing.ts'
import { preparedPlatform as platform } from './testing.ts'
import {
  allowed,
  authorizing,
  bearerFor,
  kernel,
  seed,
  signIn,
  unique,
} from './probe.ts'
import { letter } from '../../packages/cloudflare-mail/testing.ts'
import { HELLO } from '../../packages/mcp/testing.ts'

let ELI = 'e0000000-0000-4000-8000-000000000002'
let words = {
  $defs: {
    order: {
      tool: true,
      description: 'Order a print',
      floor: 'person',
      input: { title: { type: 'string' } },
      worker: '/order',
    },
    notes: { tool: true, description: 'Read the notes', query: '.doc' },
  },
}
let filing = {
  $defs: {
    ...words.$defs,
    print: {
      tool: true,
      description: 'Print a book',
      floor: 'person',
      input: {
        pdf: { type: 'string', file: true },
        images: { type: 'array', items: { type: 'string' }, file: true },
      },
      worker: '/print',
    },
  },
}

let setup = async (declared: object = words) => {
  let p = platform(SECRET)
  let { dir, space, app } = await seeded(p.env, 'private', p.dir)
  await dir.apply(
    { entities: [{ entity: { eid: ELI }, person: {} }] },
    ADA_OWNS,
  )
  await keepDeclaration(p.env, space, app, releaseOf(app), {
    vocab: {},
    tools: parseTools(declared, ['doc']),
  })
  p.env.DISPATCH = {
    get: () => ({
      fetch: async (req: Request) =>
        Response.json({
          for: req.headers.get('x-yak-person'),
          ...await req.json(),
        }),
    }),
  } as Dispatch
  let rpc = async (method: string, params = {}, cookie?: string) => {
    let res = await apps.fetch(
      visit('/cookbook/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...cookie ? { cookie } : {},
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
      p.env,
    )
    return { status: res.status, res, body: await res.json() }
  }
  return { p, dir, rpc }
}

test('a stranger signs in at an app’s own MCP door and runs what it opened to them', async () => {
  let { p, rpc } = await setup()
  await using _ = p
  let anon = await rpc('initialize')
  assertEquals(anon.status, 401)
  let where = /resource_metadata="([^"]+)"/.exec(
    anon.res.headers.get('www-authenticate') ?? '',
  )?.[1]
  assertEquals(
    where,
    'https://ada.yaks.app/cookbook/.well-known/oauth-protected-resource/mcp',
  )
  let meta = await (await apps.fetch(new Request(where!), p.env)).json()
  assertEquals(meta.resource, 'https://ada.yaks.app/cookbook/mcp')
  assertEquals(meta.authorization_servers, ['https://yaks.app'])

  let eli = await as(ELI)
  let hello = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'probe', version: '0' },
  }, eli)
  assertEquals(hello.body.result.serverInfo.name, 'cookbook')
  let { tools } = (await rpc('tools/list', {}, eli)).body.result
  assertEquals(tools.map((t: { name: string }) => t.name), ['order'])
  let ordered = (await rpc('tools/call', {
    name: 'order',
    arguments: { title: 'Pip' },
  }, eli)).body.result
  assertEquals(ordered.structuredContent, { for: ELI, title: 'Pip' })
  let members = await rpc('tools/call', { name: 'notes' }, eli)
  assertMatch(members.body.error.message, /Tool notes not found/)

  // Its owner is served every command the app lets them in to.
  let owner = (await rpc('tools/list', {}, await as(ADA))).body.result
  assertEquals(owner.tools.map((t: { name: string }) => t.name).sort(), [
    'notes',
    'order',
  ])
})

// The home app is mounted at the space's root, but a client signs in to the
// door at the address it connected to.
test('a space’s home app names its sign-in details under the address asked', async () => {
  let { p, dir, rpc } = await setup()
  await using _ = p
  let app = (await dir.app((await dir.space('ada'))!, 'cookbook'))!
  await dir.stamp({ entities: [{ entity: { eid: app.eid }, home: {} }] })
  let { res } = await rpc('initialize')
  assertStringIncludes(
    res.headers.get('www-authenticate') ?? '',
    'https://ada.yaks.app/cookbook/.well-known/oauth-protected-resource/mcp',
  )
})

// ChatGPT hands a file from the conversation by a temporary address only its
// file service answers; the app reads it later, as the customer's own.
test('a file handed to an app’s door is kept as the customer’s and read by its address', async () => {
  let { p, rpc } = await setup(filing)
  await using _ = p
  let art = new TextEncoder().encode('a page of art')
  p.env.CHAT_FILE_FETCH = ((input: URL | RequestInfo) =>
    Promise.resolve(
      String(input).startsWith('https://files.oaiusercontent.com/')
        ? new Response(art, { headers: { 'content-type': 'image/png' } })
        : new Response(null, { status: 404 }),
    )) as typeof fetch
  let eli = await as(ELI)
  let { tools } = (await rpc('tools/list', {}, eli)).body.result
  let print = tools.find((t: { name: string }) => t.name == 'print')
  assertEquals(print._meta, { 'openai/fileParams': ['pdf', 'images'] })
  let chat = {
    download_url: 'https://files.oaiusercontent.com/page?sig=x',
    file_id: 'file_1',
    file_name: 'page.png',
  }
  let printed = (await rpc('tools/call', {
    name: 'print',
    arguments: {
      pdf: 'https://example.com/book.pdf',
      images: [chat, { download_url: 'https://example.com/2.png' }],
    },
  }, eli)).body.result
  let sha = await addressOf(art)
  assertEquals(printed.structuredContent, {
    for: ELI,
    pdf: 'https://example.com/book.pdf',
    images: [sha, 'https://example.com/2.png'],
  })
  let refused = (await rpc('tools/call', {
    name: 'print',
    arguments: { pdf: { name: 'book.pdf' } },
  }, eli)).body.result
  assert(refused.isError)
})

test('a stranger’s page reaches only what the app opened to anyone signed in', async () => {
  let { p } = await setup()
  await using _ = p
  let eli = await as(ELI)
  let listed = await (await apps.fetch(
    visit('/cookbook/api/commands', { headers: { cookie: eli } }),
    p.env,
  )).json()
  assertEquals(Object.keys(listed), ['order'])
  let run = async (name: string) =>
    await apps.fetch(
      visit('/cookbook/api/command', {
        method: 'POST',
        headers: { cookie: eli, 'content-type': 'application/json' },
        body: JSON.stringify({ name, args: { title: 'Pip' } }),
      }),
      p.env,
    )
  assertEquals((await (await run('order')).json()).value, {
    answer: JSON.stringify({ for: ELI, title: 'Pip' }),
  })
  assertEquals((await run('notes')).status, 403)
})

test('an authorization names an app’s door by the address it serves at', async () => {
  let { p, dir } = await setup()
  await using _ = p
  let at = (url: string) => appAt(p.env, dir, url).then((a) => a?.app.slug)
  assertEquals(await at('https://ada.yaks.app/cookbook/mcp'), 'cookbook')
  for (
    let url of [
      'https://ada.yaks.app/cookbook/mcp?x=1',
      'https://ada.yaks.app/cookbook/api',
      'https://ada.yaks.app/nothing/mcp',
      'http://ada.yaks.app/cookbook/mcp',
      'https://elsewhere.example/mcp',
    ]
  ) assert(!await at(url), url)
})

// The whole sign-in an assistant makes, through the kernel: the token a person
// grants for one app's door opens that door, and never their account.
test('a token granted for an app’s door opens it and nothing else', async () => {
  let k = await kernel()
  let slug = unique('shop'), name = 'prints'
  await seed(k, [{ slug, apps: [name] }])
  let host = `${slug}.${k.host}`
  let door = `https://${host}/${name}/mcp`
  let ask = await authorizing(k, { name: 'An assistant', resource: door })
  // Signed out, the customer is asked to sign in to that app, not sold apps.
  let card = await (await k.at(k.host, `/oauth/authorize?${ask.q}`)).text()
  assertMatch(card, new RegExp(`Use ${name} from An assistant`))
  assertMatch(
    card,
    new RegExp(`An assistant [^<]*would like to use ${name}\\.`),
  )
  // Its code comes in the shop's letter, not the Operator's.
  let email = `${unique('buyer')}@${k.host}`
  let asked = await k.at(k.host, '/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ address: email, q: ask.q }).toString(),
  })
  await asked.body?.cancel()
  let sent = await letter(k, email, 'sign-in code')
  assertEquals([sent.subject.slice(7), sent.name], [
    `is your ${name} sign-in code`,
    name,
  ])
  assertStringIncludes(sent.body, `sign in to ${name}`)
  let stranger = await signIn(k)
  let consent = await (await k.at(k.host, `/oauth/authorize?${ask.q}`, {
    headers: { cookie: stranger.cookie },
  })).text()
  assertStringIncludes(consent, `would like to use ${name} as`)

  let bearer = await bearerFor(k, stranger.cookie, door)
  let hello = (to: string, path: string) =>
    k.at(to, path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: HELLO,
      }),
    })
  let opened = await hello(host, `/${name}/mcp`)
  assertEquals(opened.status, 200)
  assertEquals((await opened.json()).result.serverInfo.name, name)
  let account = await hello(k.host, '/mcp')
  assertEquals(account.status, 401)
  await account.body?.cancel()
  // It names its account, as the consent page that granted it already did.
  let named = await k.at(k.host, '/oauth/userinfo', {
    headers: { authorization: `Bearer ${bearer}` },
  })
  assertEquals(await named.json(), {
    sub: stranger.person,
    email: stranger.email,
  })

  // Its grant is held to the door: a token asked for the account is refused.
  let { q, client_id, back, verifier } = await authorizing(k, {
    resource: door,
  })
  let allow = await allowed(k, q, stranger.cookie)
  let code = new URL(allow.headers.get('location')!).searchParams.get('code')!
  let widened = await k.at(k.host, '/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id,
      redirect_uri: back,
      code_verifier: verifier,
      resource: `https://${k.host}/mcp`,
    }).toString(),
  })
  assertEquals((await widened.json()).access_token, undefined)
})
