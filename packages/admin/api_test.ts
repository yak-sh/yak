// The pure seams of the platform client: where a store answers, what a
// session says about itself, which letter carries the code, and how a tool's
// reply reads once the envelope is off.
import { clock, test } from '@yaks/testing'
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import { type Bundle, graph } from '@yaks/graph'
import { parse } from '@yaks/query'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { CallError } from '@yaks/tools'
import { lined } from '@yaks/store/page-wire'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { PACE } from '@yaks/operator/operator-graph'
import { DEPLOY_RECEIPTS, IDEMPOTENCY } from '@yaks/api/headers'
import { FORWARDED } from './forward.ts'
import {
  acceptInvite,
  browse,
  claimsOf,
  codeFor,
  codeIn,
  cookieOf,
  doomedIn,
  feeNow,
  inviteIn,
  linkFor,
  listedOn,
  operatorCopies,
  operatorPage,
  plain,
  reconnect,
  renewing,
  rpc,
  saidBy,
  saidOn,
  storePage,
  storeQuery,
  storeUrl,
  timing,
} from './api.ts'

test('an invitation is accepted through the invitee session', async () => {
  let url = 'https://yaks.app/invite?t=sealed'
  let mail: Bundle = {
    entity: { eid: crypto.randomUUID() },
    mail: { to: 'admin@bot.yak.sh' },
    doc: { body: `Accept with one click:\n\n${url}\n` },
  }
  assertEquals(inviteIn(mail, 'admin@bot.yak.sh'), url)
  assertThrows(() => inviteIn(mail, 'other@bot.yak.sh'), CallError)
  let old = globalThis.fetch
  let sent: RequestInit | undefined
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    sent = init
    return Promise.resolve(new Response(null, { status: 303 }))
  }) as typeof fetch
  try {
    await acceptInvite('private.session', mail, 'admin@bot.yak.sh')
    assertEquals(sent?.headers, {
      cookie: 'yak_session=private.session; __Host-yak_session=private.session',
    })
    assertEquals(sent?.redirect, 'manual')
  } finally {
    globalThis.fetch = old
  }
})

test('rows copied to a space wait as its store asks, and a stopped one is sent again', async () => {
  let old = globalThis.fetch
  let time = clock(), at: number[] = []
  let answers = [
    Response.json([], { headers: { [PACE]: '30000' } }),
    Response.json({ message: 'over' }, {
      status: 429,
      headers: { 'retry-after': '50' },
    }),
    Response.json([]),
    Response.json([], { headers: { [PACE]: '1800000' } }),
    Response.json([], { headers: { [PACE]: '1800000' } }),
  ]
  globalThis.fetch = (() => {
    at.push(time.now())
    return Promise.resolve(answers.shift()!)
  }) as typeof fetch
  try {
    let copy = operatorCopies('private.session', 'ada', undefined, time)
    let send = (check = false) => copy([{ entity: { eid: 'a' } }], check)
    await send()
    let second = send()
    await time.advance(30_000)
    await time.advance(50_000)
    await second
    await send()
    // An hour's share is not waited out.
    await assertRejects(() => send(), CallError, 'are not sent twice')
    await send(true)
    await assertRejects(() => send(true), CallError, 'with fewer rows')
    assertEquals(at, [0, 30_000, 80_000, 80_000, 80_000])
  } finally {
    globalThis.fetch = old
  }
})

let letter = (title: string, to: string, at: string): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  doc: { title },
  mail: { to, at },
})

test('an app store answers under its space, the front page at the root', () => {
  assertEquals(
    storeUrl('jeff/recipes', '/query', 'yaks.app'),
    'https://jeff.yaks.app/recipes/api/query',
  )
  assertEquals(
    storeUrl('jeff', '/apply', 'yaks.app'),
    'https://jeff.yaks.app/api/apply',
  )
  for (let at of ['', '.email', 'jeff/.email', 'jeff/recipes/more']) {
    let error = assertThrows(
      () => storeUrl(at, '/query', 'yaks.app'),
      CallError,
      'not a space or space/app',
    )
    assertEquals(error.code, 'where')
  }
})

test('admin query sends joined filters as the page reads them', async () => {
  let old = globalThis.fetch
  let lines: string[] = []
  globalThis.fetch = ((input: string) => {
    lines.push(lined(new URL(input).search.slice(1)))
    return Promise.resolve(Response.json([]))
  }) as typeof fetch
  try {
    let session = 'a1b2c3'
    let at = 'yourname'
    let eid = '97d31ac6-ffce-46ef-b88f-f31868df02a6'
    await storeQuery(session, at, [`.entry.session=${eid}&?content`])
    await storeQuery(session, at, [`.entry.session=${eid}`, '?content'])
    assertEquals(parse(lines[0]), parse(lines[1]))
  } finally {
    globalThis.fetch = old
  }
})

test('admin query reaches the platform directory by its space or store name', async () => {
  let old = globalThis.fetch
  let calls: unknown[] = []
  let rows = [{ entity: { eid: 'app-1' }, app: { slug: 'recipes' } }]
  globalThis.fetch = ((url: string, init: RequestInit) => {
    calls.push({
      path: new URL(url).pathname,
      headers: init.headers,
      params: init.body ? JSON.parse(String(init.body)).params : null,
    })
    return Promise.resolve(Response.json({
      result: { structuredContent: { result: rows } },
    }))
  }) as typeof fetch
  try {
    for (let at of [PLATFORM_STORE.split('/')[0], PLATFORM_STORE]) {
      assertEquals(await storeQuery('session', at, ['.app', '?doc']), rows)
    }
    assertEquals(
      calls,
      Array(2).fill({
        path: '/mcp',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer session',
        },
        params: {
          name: 'graph_query',
          arguments: { app: PLATFORM_STORE, q: '.app&?doc' },
        },
      }),
    )
  } finally {
    globalThis.fetch = old
  }
})

test('an answer without bundles says what the connector sent', async () => {
  let old = globalThis.fetch
  globalThis.fetch = (() =>
    Promise.resolve(Response.json({
      result: {
        content: [{ type: 'text', text: 'kept as r1' }],
        structuredContent: { id: 'r1', bytes: 48742 },
      },
    }))) as typeof fetch
  try {
    await assertRejects(
      () => storeQuery('session', 'jeff/recipes', ['.alias']),
      Error,
      'graph_query answered no bundles: {"id":"r1","bytes":48742}',
    )
  } finally {
    globalThis.fetch = old
  }
})

test('a session says whose it is without the secret', () => {
  let body = btoa(JSON.stringify({ person: 'p-1', space: null, exp: 42 }))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  assertEquals(claimsOf(`${body}.mac`), { person: 'p-1', space: null, exp: 42 })
  assertEquals(claimsOf('not-a-token'), null)
  assertEquals(claimsOf(''), null)
})

test('the session is read off the card’s own set-cookie', () => {
  assertEquals(
    cookieOf('yak_session=tok.en; Domain=yaks.app; Path=/; HttpOnly'),
    'tok.en',
  )
  assertEquals(cookieOf('other=1; Path=/'), null)
  assertEquals(cookieOf(null), null)
})

test('the code is the newest letter to THIS address since the ask', () => {
  let letters = [
    letter(
      '111111 is your yaks.app code',
      'probe@bot.yak.sh',
      '2026-09-04T12:00:00Z',
    ),
    letter(
      '222222 is your yaks.app code',
      'probe@bot.yak.sh',
      '2026-09-04T12:05:00Z',
    ),
    letter(
      '333333 is your yaks.app code',
      'other@bot.yak.sh',
      '2026-09-04T12:06:00Z',
    ),
    letter(
      'a letter about nothing',
      'probe@bot.yak.sh',
      '2026-09-04T12:07:00Z',
    ),
  ]
  let since = Date.parse('2026-09-04T11:59:00Z')
  assertEquals(codeIn(letters, 'probe@bot.yak.sh', since), '222222')
  // A code that predates the ask is a stale one: it would fail its own mac.
  assertEquals(
    codeIn(letters, 'probe@bot.yak.sh', Date.parse('2026-09-04T12:06:00Z')),
    null,
  )
  assertEquals(codeIn(letters, 'nobody@bot.yak.sh', since), null)
  assertEquals(codeIn([], 'probe@bot.yak.sh', since), null)
})

// An in-memory graph holding the letters, answering the query as a store
// does: the recipient and the window select, and the limit keeps what it
// keeps.
let entity: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
  },
}

let mailbox = async (letters: Bundle[]) => {
  let vocab = loadVocab([entity, docDoc, mailDoc])
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply(letters)
  return g.read
}

test('the code is found by its address among many newer letters', async () => {
  let since = Date.parse('2026-09-04T12:00:00Z')
  let ours = letter(
    '444444 is your yaks.app code',
    'probe@bot.yak.sh',
    '2026-09-04T12:00:05Z',
  )
  let others = Array.from({ length: 50 }, (_, i) =>
    letter(
      `${100000 + i} is your yaks.app code`,
      `other${i}@bot.yak.sh`,
      '2026-09-04T12:00:09Z',
    ))
  let old = letter(
    '555555 is your yaks.app code',
    'probe@bot.yak.sh',
    '2026-09-04T11:00:00Z',
  )
  let read = await mailbox([old, ours, ...others])
  assertEquals(
    await codeFor(read, 'probe@bot.yak.sh', since, {
      now: () => since + 10_000,
    }),
    '444444',
  )
})

test('a tool answers its words, and an erring one throws them', () => {
  assertEquals(
    saidBy({ content: [{ type: 'text', text: 'made notes' }] }),
    'made notes',
  )
  assertEquals(saidBy({}), '')
  let no = assertThrows(
    () =>
      saidBy({
        content: [{ type: 'text', text: 'no space notes' }],
        isError: true,
      }),
    CallError,
  )
  assertStringIncludes((no as Error).message, 'no space notes')
  assertEquals((no as CallError).code, 'mcp_tool')
})

test('a kernel page is read back as the words it says', () => {
  // The shape @yaks/site/document `shell` renders, with everything it
  // interpolated escaped on the way out (T-33166).
  let page =
    '<body><main><h1>That&#39;s done.</h1><p>shoplab.yaks.app is gone: 1 ' +
    'app, 2 files, everything they saved.</p>' +
    '<ol><li>The Shop (https://shoplab.yaks.app/shop/)</li>' +
    '<li>dana &amp; sam lose their way in</li></ol></main></body>'
  assertStringIncludes(plain(saidOn(page).title), "That's done.")
  assertStringIncludes(plain(saidOn(page).lead), 'shoplab.yaks.app is gone')
  assertEquals(listedOn(page).map(plain), [
    'The Shop (https://shoplab.yaks.app/shop/)',
    'dana & sam lose their way in',
  ])
  assertEquals(saidOn('not a page'), { title: '', lead: '' })
})

test('a redirect from a page is a refusal that says where it pointed', async () => {
  let old = globalThis.fetch
  let answer = (location: string) => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location } }),
      )) as typeof fetch
  }
  try {
    answer('/login?return=%2Fspace%2Fnotes%2Fdelete')
    let out = await assertRejects(() => doomedIn('s', 'notes'), CallError)
    assertEquals((out as CallError).code, 'access')
    assertStringIncludes(out.message, 'pointed to /login?return=')
    answer('https://elsewhere.example/')
    let away = await assertRejects(() => doomedIn('s', 'notes'), CallError)
    assertEquals((away as CallError).code, 'redirect')
    assertStringIncludes(away.message, 'pointed to https://elsewhere.example/')
  } finally {
    globalThis.fetch = old
  }
})

// The sliding session, this end (T-35380): the platform re-mints a cookie past
// half its life, so any answer may carry a new value for the same account and
// the box must write it down — ./tools.ts keeps it in the vault behind
// `renewing`. The fetch is stubbed, and the answer is as little of one as the
// client reads: what it says, and the header a renewal would arrive in. A web
// `Response` would cost this process its whole fetch warm-up for a test that
// never leaves it.
let fee = (set?: string) => ({
  ok: true,
  status: 200,
  headers: {
    get: (name: string) => (name == 'set-cookie' ? set ?? null : null),
  },
  text: () => Promise.resolve('{"bps":250,"rate":"2.5%"}'),
})

let answering = (res: ReturnType<typeof fee>) => {
  let real = globalThis.fetch
  let sent: Record<string, string>[] = []
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    sent.push(init.headers as Record<string, string>)
    return Promise.resolve(res)
  }) as unknown as typeof fetch
  return { sent, done: () => void (globalThis.fetch = real) }
}

test('a renewed cookie is handed on, and an ordinary answer is quiet', async () => {
  let fresh: string[] = []
  renewing((v) => fresh.push(v))
  let renewed = answering(
    fee('yak_session=slid.token; Domain=yaks.app; Path=/; Max-Age=7776000'),
  )
  try {
    await linkFor('old.token')
    assertEquals(
      renewed.sent[0].cookie,
      'yak_session=old.token; __Host-yak_session=old.token',
    )
    assertEquals(fresh, ['slid.token'])
  } finally {
    renewed.done()
  }
  // Nothing set, and the very cookie that was sent echoed back: neither is a
  // renewal, and neither touches the account.
  for (let set of [undefined, 'yak_session=old.token; Path=/']) {
    let quiet = answering(fee(set))
    try {
      await linkFor('old.token')
      assertEquals(fresh, ['slid.token'])
    } finally {
      quiet.done()
    }
  }
  renewing(() => {})
})

// A connection that failed while connecting is sent again; a failure after
// it may have arrived, so it is thrown on the first try, unless the call only
// reads.
let failing = (fails: Error[]) => {
  let real = globalThis.fetch
  let tries = 0
  globalThis.fetch = (() => {
    let fail = fails[tries++]
    return fail ? Promise.reject(fail) : Promise.resolve(fee())
  }) as unknown as typeof fetch
  return { tries: () => tries, done: () => void (globalThis.fetch = real) }
}

let reset = new TypeError(
  'error sending request for url (https://yaks.app/fee): client error ' +
    '(Connect): Connection reset by peer (os error 104)',
)

test('a request that never connected is sent again, and nothing else is', async () => {
  let was = { ...reconnect }, paused: number[] = []
  Object.assign(reconnect, {
    pauses: [1, 2],
    sleep: (ms: number) => Promise.resolve(void paused.push(ms)),
  })
  let flaky = failing([new TypeError('fetch failed', { cause: reset }), reset])
  try {
    assertEquals((await feeNow('a.token')).bps, 250)
    assertEquals([flaky.tries(), paused.splice(0)], [3, [1, 2]])
  } finally {
    flaky.done()
  }
  let down = failing([reset, reset, reset])
  try {
    await assertRejects(() => feeNow('a.token'), TypeError, '(Connect)')
    assertEquals([down.tries(), paused.splice(0)], [3, [1, 2]])
  } finally {
    down.done()
  }
  let pipe = new TypeError(
    'error sending request: client error (SendRequest): connection error: ' +
      'stream closed because of a broken pipe',
  )
  let cut = failing([pipe])
  try {
    await assertRejects(() => feeNow('a.token'), TypeError, 'broken pipe')
    assertEquals([cut.tries(), paused], [1, []])
  } finally {
    cut.done()
  }
  let page = failing([pipe, pipe])
  try {
    assertEquals(
      (await storePage<{ bps: number }>('a.token', 'ada/app', {})).bps,
      250,
    )
    assertEquals([page.tries(), paused], [3, [1, 2]])
  } finally {
    page.done()
    Object.assign(reconnect, was)
  }
})

let lost = (phase: string, message: string) =>
  new TypeError('fetch failed', {
    cause: new Error(
      `error sending request: client error (${phase}): ${message}`,
    ),
  })

let refused = lost('Connect', 'tcp connect error: Connection refused')
let closed = lost('SendRequest', 'connection closed before message completed')
let through = FORWARDED + 'http://127.0.0.1:5176/'

let releasing = (op: string) =>
  rpc(through)('tools/call', { name: 'app_files', arguments: { op } })
let browseReply = () =>
  new Response(null, {
    headers: { 'content-type': 'application/vnd.yaks.browse' },
  })

let visiting = () => browse(through, { url: 'https://yaks.app/admin' })

for (
  let [name, call, failure, retry] of [
    [
      'release connects after a restart',
      () => releasing('list'),
      refused,
      true,
    ],
    [
      'release reads again after a dropped connection',
      () => releasing('list'),
      closed,
      true,
    ],
    ['browse reads again after a dropped connection', visiting, closed, true],
    [
      'a release write can retry a refused connection',
      () => releasing('write'),
      refused,
      true,
    ],
    [
      'a release write does not replay after sending',
      () => releasing('write'),
      closed,
      false,
    ],
    [
      'an interactive browse does not replay after sending',
      () =>
        browse(through, {
          url: 'https://yaks.app/admin',
          steps: [{ tap: 'button' }],
        }),
      closed,
      false,
    ],
  ] as const
) {
  test(name, async () => {
    let real = globalThis.fetch
    let sleep = reconnect.sleep
    let sent: (BodyInit | null | undefined)[] = []
    let probes = 0
    reconnect.sleep = () => Promise.resolve()
    globalThis.fetch = ((url: string, init: RequestInit) => {
      if (init.method == 'HEAD') {
        assertEquals(url, 'http://127.0.0.1:5176/')
        assertEquals(init.headers, undefined)
        return ++probes == 1
          ? Promise.reject(refused)
          : Promise.resolve(new Response(null, { status: 400 }))
      }
      sent.push(init.body)
      return sent.length == 1 ? Promise.reject(failure) : Promise.resolve(
        call === visiting
          ? browseReply()
          : Response.json({ result: {}, text: 'ready' }),
      )
    }) as typeof fetch
    try {
      if (retry) {
        await call()
        assertEquals([sent.length, probes], [2, 2])
        assertEquals(sent[1], sent[0])
      } else {
        await assertRejects(call, TypeError, 'fetch failed')
        assertEquals([sent.length, probes], [1, 0])
      }
    } finally {
      reconnect.sleep = sleep
      globalThis.fetch = real
    }
  })
}

test('an interrupted deployment reply is requested with the same receipt only on connectors that keep it', async () => {
  let real = globalThis.fetch, sleep = reconnect.sleep
  reconnect.sleep = () => Promise.resolve()
  try {
    for (let supported of [true, false]) {
      let ids: (string | null)[] = []
      globalThis.fetch = ((_url: string, init: RequestInit) => {
        let call = JSON.parse(String(init.body))
        if (call.params.name == 'app_files') {
          return Promise.resolve(Response.json({ result: {} }, {
            headers: supported ? { [DEPLOY_RECEIPTS]: '1' } : {},
          }))
        }
        ids.push(new Headers(init.headers).get(IDEMPOTENCY))
        return Promise.resolve(
          ids.length == 1
            ? new Response('Admin forwarding failed', { status: 502 })
            : Response.json({ result: { version: 42 } }),
        )
      }) as typeof fetch
      let ask = rpc(through)
      await ask('tools/call', { name: 'app_files', arguments: { op: 'list' } })
      let deploy = () => ask('tools/call', { name: 'app_deploy' })
      if (supported) {
        assertEquals(await deploy(), { version: 42 })
        assertEquals([ids.length, !!ids[0], ids[0] == ids[1]], [2, true, true])
      } else {
        await assertRejects(deploy, Error, '/mcp said 502')
        assertEquals(ids, [null])
      }
    }
  } finally {
    globalThis.fetch = real
    reconnect.sleep = sleep
  }
})

// The platform's own failure page, as kernel.ts answers a defect.
let oops = () =>
  new Response('<html>Something went wrong.</html>', {
    status: 500,
    headers: { 'content-type': 'text/html', 'x-request-id': 'req-1' },
  })

let answers = (made: (() => Response)[]) => {
  let real = globalThis.fetch
  let asked: string[] = []
  globalThis.fetch = ((url: string) => {
    asked.push(url)
    return Promise.resolve((made[asked.length - 1] ?? made.at(-1)!)())
  }) as typeof fetch
  return { asked, done: () => void (globalThis.fetch = real) }
}

test('a copy page the platform failed or cut short is asked again, and a failure names the door and its request', async () => {
  let was = { ...reconnect }, paused: number[] = []
  Object.assign(reconnect, {
    pauses: [1, 2],
    sleep: (ms: number) => Promise.resolve(void paused.push(ms)),
  })
  let through = `${FORWARDED}http://127.0.0.1:5176/`
  let page = answers([oops, oops, () => Response.json({ last: null })])
  try {
    assertEquals(await storePage(through, 'ada/app', {}), { last: null })
    assertEquals([page.asked.length, paused.splice(0)], [3, [1, 2]])
  } finally {
    page.done()
  }
  let down = answers([oops])
  try {
    await assertRejects(
      () => storePage(through, 'ada/app', {}),
      Error,
      '/api/store-copy said 500 (request req-1)',
    )
    assertEquals([down.asked.length, paused.splice(0)], [3, [1, 2]])
    await assertRejects(
      () => feeNow(through),
      Error,
      '/api/fee said 500 (request req-1)',
    )
    assertEquals([down.asked.length, paused], [4, []])
  } finally {
    down.done()
  }
  let short = () =>
    new Response('{"plan":{"tables":[{"na', {
      headers: { 'content-type': 'application/json', 'x-request-id': 'req-2' },
    })
  let healed = answers([short, () => Response.json({ last: null })])
  try {
    assertEquals(await operatorPage(through, 'ada', {}), { last: null })
    assertEquals([healed.asked.length, paused.splice(0)], [2, [1]])
  } finally {
    healed.done()
  }
  let cut = answers([short])
  try {
    await assertRejects(
      () => storePage(through, 'ada/app', {}),
      Error,
      '/api/store-copy said 200, its JSON cut short at 23 bytes (request req-2)',
    )
    assertEquals([cut.asked.length, paused], [3, [1, 2]])
  } finally {
    cut.done()
    Object.assign(reconnect, was)
  }
  let dropped = answers([() =>
    new Response(
      new ReadableStream({
        start: (c) =>
          c.error(new TypeError('error reading a body from connection')),
      }),
      { headers: { 'x-request-id': 'req-3' } },
    )])
  try {
    await assertRejects(
      () => feeNow(through),
      Error,
      '/api/fee said 200, but its connection closed before its answer arrived (error reading a body from connection); ask again (request req-3)',
    )
  } finally {
    dropped.done()
  }
})

test('an expired MCP session is a refusal, not a defect', async () => {
  let stub = answering({
    ...fee(),
    ok: false,
    status: 401,
    text: () =>
      Promise.resolve(JSON.stringify({
        error: {
          code: 'unauthorized',
          message: 'sign in at https://yaks.app/login to reach your apps',
        },
      })),
  })
  try {
    let error = await assertRejects(
      () =>
        rpc('expired.token')('tools/call', {
          name: 'app_list',
          arguments: {},
        }),
      CallError,
      'sign in at https://yaks.app/login',
    )
    assertEquals(error.code, 'unauthorized')
  } finally {
    stub.done()
  }
})

test('an MCP protocol refusal is caller input, not a defect', async () => {
  let old = globalThis.fetch
  globalThis.fetch = (() =>
    Promise.resolve(Response.json({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32602, message: 'Tool space_list not found' },
    }))) as typeof fetch
  try {
    let error = await assertRejects(
      () =>
        rpc('session')('tools/call', {
          name: 'space_list',
          arguments: {},
        }),
      CallError,
      'Tool space_list not found',
    )
    assertEquals(error.code, 'mcp_request')
  } finally {
    globalThis.fetch = old
  }
})

test('an MCP door refusal keeps its code and message for every 4xx', async () => {
  let old = globalThis.fetch
  try {
    for (let status of [400, 403, 404, 409, 413, 422, 429]) {
      globalThis.fetch = (() =>
        Promise.resolve(Response.json({
          error: {
            code: 'not_a_writer',
            message: 'this instrument cannot write',
          },
        }, { status }))) as typeof fetch
      let error = await assertRejects(
        () => rpc('session')('tools/call', { name: 'app_list', arguments: {} }),
        CallError,
      )
      assertEquals(error.code, 'not_a_writer')
      assertEquals(error.message, 'this instrument cannot write')
    }
  } finally {
    globalThis.fetch = old
  }
})

test('an MCP 500 names its request without dumping an HTML page', async () => {
  let old = globalThis.fetch
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response('<html>Something went wrong.</html>', {
        status: 500,
        headers: {
          'content-type': 'text/html',
          'x-request-id': '4eea153b-f8ad-46fa-8f89-2c54f70fa014',
        },
      }),
    )) as typeof fetch
  try {
    let error = await assertRejects(
      () => rpc('session')('tools/list'),
      Error,
    )
    assertEquals(
      error.message,
      '/mcp said 500 (request 4eea153b-f8ad-46fa-8f89-2c54f70fa014)',
    )
  } finally {
    globalThis.fetch = old
  }
})

test('an edge MCP 500 names its Cloudflare ray', async () => {
  let old = globalThis.fetch
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response('<html>Unavailable</html>', {
        status: 500,
        headers: {
          'content-type': 'text/html',
          'cf-ray': 'ray-123',
        },
      }),
    )) as typeof fetch
  try {
    let error = await assertRejects(
      () => rpc('session')('tools/list'),
      Error,
    )
    assertEquals(error.message, '/mcp said 500 (Cloudflare ray ray-123)')
  } finally {
    globalThis.fetch = old
  }
})

test("an app store's refusal keeps its code, rather than becoming a defect", async () => {
  let stub = answering({
    ...fee(),
    ok: false,
    status: 403,
    text: () =>
      Promise.resolve(JSON.stringify({
        error: {
          code: 'not_a_reader',
          message: "this app is its owner's — they can let you in",
        },
      })),
  })
  try {
    let error = await assertRejects(
      () => storeQuery('someone.token', 'mom', ['.recipe']),
      CallError,
      "this app is its owner's",
    )
    assertEquals(error.code, 'not_a_reader')
  } finally {
    stub.done()
  }
})

test("a door's own refusal is a call refusal, not a defect", async () => {
  let stub = answering({
    ...fee(),
    ok: false,
    status: 409,
    text: () =>
      Promise.resolve(JSON.stringify({
        error: 'Refused',
        message: 'the fee moved since it was read',
      })),
  })
  try {
    let error = await assertRejects(
      () => feeNow('owner.token'),
      CallError,
      'the fee moved since it was read',
    )
    assertEquals(error.code, 'conflict')
  } finally {
    stub.done()
  }
})

test("a missing app's HTML 404 is a missing refusal, not a defect", async () => {
  let stub = answering({
    ...fee(),
    ok: false,
    status: 404,
    text: () =>
      Promise.resolve(
        '<!doctype html><html><body><h1>Nothing here yet.</h1>' +
          '<p>There are no apps at this address yet.</p></body></html>',
      ),
  })
  try {
    let error = await assertRejects(
      () => storeQuery('someone.token', 'sbx37901', ['.entity']),
      CallError,
      '404 Nothing here yet. There are no apps at this address yet.',
    )
    assertEquals(error.code, 'missing')
    assertEquals(error.message.includes('<'), false)
  } finally {
    stub.done()
  }
})

// `yak --timing`, this end: the account's calls do not go through the
// connector door, so `sent` says the same line for them (@yaks/api `timed`).
// The stub answers the header a platform answer would carry.
test('--timing says one line per account call, and none without', async () => {
  let said: string[] = []
  let say = timing.say
  timing.say = (line) => said.push(line)
  let stub = answering({
    ...fee(),
    headers: {
      get: (name: string) =>
        name == 'server-timing' ? 'hops;dur=2, total;dur=31' : null,
    },
  })
  try {
    timing.on = true
    await feeNow('a.token')
    timing.on = false
    await feeNow('a.token')
  } finally {
    timing.say = say
    stub.done()
  }
  assertEquals(said, ['GET /api/fee 200  hops;dur=2, total;dur=31'])
})
