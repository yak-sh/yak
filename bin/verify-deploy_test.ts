// The verifier's pure seams over a fake fetch: what counts as a good door, a
// good connector answer, and a fault in a line of tail. The live site and the
// wrangler subprocess are the impure edges and are not exercised here — the
// point of the fake is that a check can be wrong without a deploy being wrong.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  connector,
  door,
  DOORS,
  events,
  fault,
  main,
  PRICING,
  verify,
} from './verify-deploy.ts'

let SITE = 'https://yaks.app'

// A fetch that answers from a table: path → [status, body, location]. Anything not in
// the table 404s, so a missed door shows up as a failure rather than a pass.
type Reply = [number, string, string?]
let fake = (table: Record<string, Reply>) =>
  ((url: string | URL | Request, init?: RequestInit) => {
    let { pathname, search } = new URL(String(url))
    let path = pathname + search
    let [status, body, location] =
      table[init?.method == 'POST' ? `POST ${path}` : path] ??
        [404, '']
    return Promise.resolve(
      new Response(body, {
        status,
        headers: location ? { location } : {},
      }),
    )
  }) as typeof fetch

let TOOLS = JSON.stringify({ result: { tools: [{ name: 'about' }] } })
let AGENTS = '/manage/account/agents'
let login = (site = SITE, back = site + AGENTS) =>
  `${site}/login?return=${encodeURIComponent(back)}`

let healthy = (site = SITE) => {
  let table: Record<string, Reply> = { 'POST /mcp?auth=mixed': [200, TOOLS] }
  for (let path of DOORS) table[path] = [200, PRICING.has]
  table['/connect'] = [302, '', AGENTS]
  table[AGENTS] = [303, '', login(site)]
  return table
}

test('verify: public pages, Agents after sign-in, and about listed is silence', async () => {
  assertEquals(await verify(fake(healthy()), SITE), [])
})

test('verify: staging probes its own doors and tails its own worker', async () => {
  for (let staging of [false, true]) {
    let site = staging ? 'https://yaks.fyi' : SITE
    let fetchDoor = fake(healthy(site))
    let seen: string[] = []
    let get = ((url, init) => {
      seen.push(new URL(String(url)).origin)
      return fetchDoor(url, init)
    }) as typeof fetch
    let tailed = false
    let follow = (secs: number, environment = false) => {
      assertEquals([secs, environment], [1, staging])
      tailed = true
      return Promise.resolve([3, [] as string[]] as const)
    }
    assertEquals(
      await main(
        staging ? ['--staging', '--tail', '1'] : ['--tail', '1'],
        get,
        follow,
      ),
      0,
    )
    assertEquals(tailed, true)
    let app = site.replace('//', '//yourname.')
    assertEquals(seen.filter((at) => at == app), [app])
    assertEquals(
      seen.filter((at) => at != app),
      Array(DOORS.length + 2).fill(site),
    )
  }
})

test('verify: a door that moved names itself and its status', async () => {
  let table = healthy()
  table['/pricing'] = [500, '']
  assertEquals(await verify(fake(table), SITE), ['/pricing: 500, want 200'])
})

test('verify: a door that vanished is a 404, not a crash', async () => {
  let table = healthy()
  delete table['/connect']
  assertEquals(await verify(fake(table), SITE), [
    `/connect: 404 (no location), want 302 ${AGENTS}`,
  ])
})

test('connect: the first redirect must lead to Agents', async () => {
  for (
    let [status, location] of [
      [200, undefined],
      [302, undefined],
      [302, 'https://foreign.test' + AGENTS],
      [303, AGENTS],
      [303, '/login?return=%2Fconnect'],
    ] as const
  ) {
    let table = healthy()
    table['/connect'] = [status, '', location]
    assertEquals(
      await door(fake(table), SITE, '/connect'),
      `/connect: ${status} ${location ?? '(no location)'}, want 302 ${AGENTS}`,
    )
  }
})

test('connect: Agents must send a stranger to sign in with Agents as the return URL', async () => {
  for (
    let [status, location] of [
      [200, undefined],
      [302, login()],
      [303, '/login'],
      [303, login(SITE, SITE + '/connect')],
      [303, login(SITE, 'https://foreign.test' + AGENTS)],
      [303, login('https://foreign.test', SITE + AGENTS)],
    ] as const
  ) {
    let table = healthy()
    table[AGENTS] = [status, '', location]
    assertEquals(
      await door(fake(table), SITE, '/connect'),
      `${AGENTS}: ${status} ${
        location ?? '(no location)'
      }, want 303 ${login()}`,
    )
  }
})

test('verify: pricing must show the price and hide the checkout door', async () => {
  let bare = healthy()
  bare['/pricing'] = [200, 'free forever']
  assertEquals(await verify(fake(bare), SITE), [
    `/pricing: no ${PRICING.has} on the page`,
  ])

  let leaky = healthy()
  leaky['/pricing'] = [200, `${PRICING.has} at checkout.stripe.com/c/pay`]
  assertEquals(await verify(fake(leaky), SITE), [
    '/pricing: leaks checkout.stripe.com',
  ])
})

test('connector: 200 without `about` is a failure, and names what it got', async () => {
  let table = healthy()
  table['POST /mcp?auth=mixed'] = [
    200,
    JSON.stringify({ result: { tools: [{ name: 'x' }] } }),
  ]
  assertEquals(
    await connector(fake(table), SITE),
    '/mcp: tools/list has no `about` (x)',
  )

  table['POST /mcp?auth=mixed'] = [200, 'not json']
  assertEquals(
    await connector(fake(table), SITE),
    '/mcp: tools/list has no `about` (nothing)',
  )
})

test('connector: the auth challenge is a failure here — this door is public', async () => {
  let table = healthy()
  table['POST /mcp?auth=mixed'] = [401, '']
  assertEquals(await connector(fake(table), SITE), '/mcp: 401, want 200')
})

test('verify: a fetch that throws is reported, not thrown', async () => {
  let dead = (() => Promise.reject(new Error('dns'))) as typeof fetch
  assertEquals((await verify(dead, SITE)).length, DOORS.length + 2)
})

test('events: pretty-printed objects, diagnostics skipped, tail kept', () => {
  let text = [
    'Successfully created tail',
    '{',
    '  "outcome": "ok",',
    '  "event": { "response": { "status": 200 } }',
    '}',
    '{ "cwd": nope }',
    '{"outcome":"exception"}',
    '{',
    '  "outcome": "ok"',
  ].join('\n')
  let [rows, rest] = events(text)
  assertEquals(rows, [
    { outcome: 'ok', event: { response: { status: 200 } } },
    { outcome: 'exception' },
  ])
  assertEquals(rest, '{\n  "outcome": "ok"')
  assertEquals(events(rest + '\n}\n'), [[{ outcome: 'ok' }], ''])
})

test('fault: 5xx and exceptions are ours, 4xx is not', () => {
  assertEquals(fault({ event: { response: { status: 200 } } }), null)
  assertEquals(fault({ event: { response: { status: 404 } } }), null)
  assertEquals(fault({ event: { response: { status: 499 } } }), null)
  assertEquals(
    fault({ event: { response: { status: 503 }, request: { url: '/mcp' } } }),
    '5xx /mcp',
  )
  assertEquals(
    fault({
      exceptions: [{ name: 'TypeError', message: 'x is not a function' }],
    }),
    'TypeError: x is not a function',
  )
  assertEquals(fault({}), null) // a cron or a tail keepalive carries no response
})
