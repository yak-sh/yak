// A person's own domain on yaks.app (domains.ts, T-33038): the records they
// add, the apex hint, the refusal without Cloudflare's credentials, and the
// ownership check against what DNS answers.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import {
  apex,
  NEEDS_ZONE,
  needsHostnames,
  ownership,
  reachable,
  records,
} from './domains.ts'
import type { Env } from './env.ts'
import { ORIGIN } from '@yaks/platform/routes'
import { CallError } from '@yaks/tools/errors'

let env = { CF_ZONE: 'zone', CF_HOSTNAMES_TOKEN: 'a-token' } as Env
// The ownership challenge Cloudflare gave `probe.example.com` on 2026-09-03.
let VERIFY = {
  type: 'txt',
  name: '_cf-custom-hostname.probe.example.com',
  value: '955d9acb-87bd-428f-a52f-f8e15a61d841',
}

test('the record a person adds is one CNAME, at the name itself', () => {
  assertEquals(records('herbusiness.com'), [
    { type: 'CNAME', name: 'herbusiness.com', value: ORIGIN },
  ])
  assertEquals(records('www.herbusiness.com')[0].name, 'www.herbusiness.com')
  assertEquals(records('probe.example.com', {}, VERIFY)[1], {
    ...VERIFY,
    type: 'TXT',
  })
})

test('the apex hint knows a bare name from one with a label', () => {
  for (let host of ['herbusiness.com', 'herbusiness.co.uk', 'a.io']) {
    assert(apex(host), host)
  }
  for (
    let host of [
      'www.herbusiness.com',
      'shop.herbusiness.co.uk',
      'a.b.io',
    ]
  ) {
    assert(!apex(host), host)
  }
})

test('with no token or no zone, every door refuses saying which is missing', () => {
  assertThrows(() => reachable({} as Env), CallError, NEEDS_ZONE)
  assertThrows(
    () => reachable({ CF_ZONE: 'zone' } as Env),
    CallError,
    needsHostnames({}),
  )
})

// ── Ownership, against the answers DNS gave ──────────────────────────────

type Call = { method: string; url: string; auth: string; body: string }

let recorded = async (
  reply: (r: Request) => Response,
  run: () => Promise<unknown>,
) => {
  let calls: Call[] = []
  let was = globalThis.fetch
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    let r = new Request(input as string, init)
    calls.push({
      method: r.method,
      url: r.url,
      auth: r.headers.get('authorization') ?? '',
      body: await r.text(),
    })
    return reply(r)
  }) as typeof fetch
  try {
    return { out: await run(), calls }
  } finally {
    globalThis.fetch = was
  }
}

test('only an exact ownership TXT answer proves control of the hostname', async () => {
  let rec = VERIFY
  let answer = { name: rec.name + '.', type: 16, data: `"${rec.value}"` }
  for (
    let [reply, expected] of [
      [{ Status: 0, Answer: [answer] }, true],
      [{ Status: 0, Answer: [{ ...answer, data: '"stale-token"' }] }, false],
      [
        { Status: 0, Answer: [{ ...answer, name: 'another.example.com' }] },
        false,
      ],
      [{ Status: 0, Answer: [{ ...answer, type: 5 }] }, false],
      [{ Status: 2, Answer: [answer] }, false],
      [{ Status: 0 }, false],
      [{
        Status: 0,
        Answer: [{
          ...answer,
          data: `"${rec.value.slice(0, 8)}" "${rec.value.slice(8)}"`,
        }],
      }, true],
    ] as const
  ) {
    let { out, calls } = await recorded(
      () => Response.json(reply),
      () => ownership(env, rec),
    )
    assertEquals(out, expected)
    let url = new URL(calls[0].url)
    assertEquals(url.hostname, 'cloudflare-dns.com')
    assertEquals(url.searchParams.get('name'), rec.name)
    assertEquals(url.searchParams.get('type'), 'TXT')
  }
  assertEquals(await ownership(env, null), false)
  assertEquals(await ownership(env, {}), false)
})
