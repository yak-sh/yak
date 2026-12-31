// Zones and their records (zones.ts), each call driven against a Cloudflare
// kept in memory: zones by name, records by id, and what a scan has found.
// The paths and envelopes are the API reference's, read 2026-12-22.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import type { Graph } from '@yaks/graph'
import type { Named, Opened } from '@yaks/domains/attach'
import { runs } from '@yaks/domains/tools'
import {
  accepted,
  dnssec,
  listed,
  provider,
  removed,
  scanned,
  standing,
  unwritten,
  written,
  zone,
} from './zones.ts'

type Row = Record<string, unknown> & { id: string }

let cloudflare = ({ refusing }: { refusing?: string } = {}) => {
  let zones = new Map<string, Row>()
  let records = new Map<string, Row>()
  let finds: Row[] = []
  let calls: string[] = []
  let n = 0
  let ok = (result: unknown, result_info?: unknown) =>
    Response.json({ success: true, errors: [], result, result_info })
  let no = (status: number, message: string) =>
    Response.json({ success: false, errors: [{ message }] }, { status })
  let page = (rows: Row[], url: URL) => {
    let size = Number(url.searchParams.get('per_page') ?? 20)
    let at = Number(url.searchParams.get('page') ?? 1)
    return ok(rows.slice((at - 1) * size, at * size), {
      page: at,
      per_page: size,
      total_count: rows.length,
      total_pages: Math.ceil(rows.length / size),
    })
  }
  let fetch = (async (input: string | Request, init?: RequestInit) => {
    let req = new Request(input as string, init)
    let url = new URL(req.url)
    let path = url.pathname.replace('/client/v4', '')
    calls.push(`${req.method} ${path}${url.search}`)
    if (req.headers.get('authorization') != 'Bearer a-token') {
      return no(403, 'no token')
    }
    let q = url.searchParams
    if (path == '/zones' && req.method == 'GET') {
      return page(
        [...zones.values()].filter((z) =>
          (!q.get('name') || z.name == q.get('name')) &&
          (!q.get('status') || z.status == q.get('status')) &&
          z.account == q.get('account.id')
        ),
        url,
      )
    }
    if (path == '/zones' && req.method == 'POST') {
      let { name, account, type } = await req.json()
      if (refusing) return no(400, refusing)
      if (zones.has(name)) return no(400, `${name} already exists`)
      let made = {
        id: `zone-${++n}`,
        name,
        type,
        account: account.id,
        status: 'pending',
        name_servers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
        original_name_servers: ['ns1.old.example'],
        original_registrar: 'namecheap, inc.',
        created_on: `2026-12-${String(n).padStart(2, '0')}T00:00:00Z`,
      }
      zones.set(name, made)
      return ok(made)
    }
    let [, id, rest = ''] = /^\/zones\/([^/]+)(\/.*)?$/.exec(path) ?? []
    let held = [...zones.values()].find((z) => z.id == id)
    if (!held) return no(404, 'no such zone')
    if (!rest && req.method == 'DELETE') {
      zones.delete(held.name as string)
      return ok({ id })
    }
    if (rest == '/dnssec') {
      return ok({ status: held.dnssec ?? 'disabled', ds: held.ds ?? null })
    }
    if (rest == '/dns_records/scan/trigger') return ok(undefined)
    if (rest == '/dns_records/scan/review' && req.method == 'GET') {
      return page(finds, url)
    }
    if (rest == '/dns_records/scan/review') {
      let { accepts } = await req.json()
      let made = (accepts as Row[]).map((r) => ({ ...r, id: `rec-${++n}` }))
      for (let r of made) records.set(r.id, r)
      finds = []
      return ok({ accepts: made, rejects: [] })
    }
    let [, rec] = /^\/dns_records(?:\/(.+))?$/.exec(rest) ?? []
    if (req.method == 'POST') {
      let made = { ...await req.json(), id: `rec-${++n}` }
      records.set(made.id, made)
      return ok(made)
    }
    if (req.method == 'DELETE' && rec) {
      records.delete(rec)
      return ok({ id: rec })
    }
    return page(
      [...records.values()].filter((r) =>
        (!q.get('type') || r.type == q.get('type')) &&
        (!q.get('name') || r.name == q.get('name'))
      ),
      url,
    )
  }) as typeof globalThis.fetch
  let account = { account: 'acct', token: 'a-token', fetch }
  return {
    account,
    at: (zone: string) => ({ zone, token: 'a-token', fetch }),
    zones,
    records,
    calls,
    found: (rows: Row[]) => finds = rows,
    has: () =>
      [...records.values()].map((r) => `${r.type} ${r.name} ${r.content}`)
        .sort(),
  }
}

test('a zone is made once for a name, and found after', async () => {
  let cf = cloudflare()
  let id = await zone(cf.account, 'ada.com')
  assertEquals(await zone(cf.account, 'ada.com'), id)
  assertEquals(cf.zones.size, 1)
  assertEquals(cf.zones.get('ada.com')!.type, 'full')
  assertEquals(cf.zones.get('ada.com')!.account, 'acct')
})

test('a zone another call made between the look and the make is the one answered', async () => {
  let cf = cloudflare()
  let looks = 0
  // The first look finds nothing, and the zone is there by the time of the make.
  let fetch = (async (input: string, init?: RequestInit) => {
    let listing = !init?.method && input.includes('/zones?name=')
    if (listing && looks++ == 0) {
      await cf.account.fetch(input.replace(/\?.*/, ''), {
        method: 'POST',
        headers: { authorization: 'Bearer a-token' },
        body: JSON.stringify({ name: 'ada.com', account: { id: 'acct' } }),
      })
      return Response.json({ success: true, result: [] })
    }
    return cf.account.fetch(input, init)
  }) as typeof globalThis.fetch
  assertEquals(
    await zone({ ...cf.account, fetch }, 'ada.com'),
    cf.zones.get('ada.com')!.id,
  )
})

test('a zone stands as Cloudflare has it, and a name with none is null', async () => {
  let cf = cloudflare()
  let id = await zone(cf.account, 'ada.com')
  assertEquals(await standing(cf.account, 'ada.com'), {
    id,
    status: 'pending',
    name_servers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
    original_name_servers: ['ns1.old.example'],
    original_registrar: 'namecheap, inc.',
    created_on: '2026-12-01T00:00:00Z',
    activated_on: null,
  })
  assertEquals(await standing(cf.account, 'nobody.com'), null)
  // Another account's zone of that name is not this account's.
  assertEquals(
    await standing({ ...cf.account, account: 'other' }, 'ada.com'),
    null,
  )
})

test('removing a zone says whether there was one', async () => {
  let cf = cloudflare()
  let id = await zone(cf.account, 'ada.com')
  assertEquals(await removed(cf.account, id), true)
  assertEquals(await removed(cf.account, id), false)
  assertEquals(await standing(cf.account, 'ada.com'), null)
})

test('a record already in the zone is not written again, and a removed one is gone', async () => {
  let cf = cloudflare()
  let z = cf.at(await zone(cf.account, 'ada.com'))
  let recs = [
    { type: 'CNAME', name: 'WWW.ada.com.', content: 'origin.example.' },
    { type: 'TXT', name: 'ada.com', content: 'v=spf1 -all' },
    { type: 'MX', name: 'ada.com', content: 'mx.example', priority: 10 },
  ]
  await written(z, recs)
  // Cloudflare may answer a TXT record's content in quotes.
  let txt = [...cf.records.values()].find((r) => r.type == 'TXT')!
  txt.content = '"v=spf1 -all"'
  await written(z, recs)
  assertEquals(cf.has(), [
    'CNAME www.ada.com origin.example.',
    'MX ada.com mx.example',
    'TXT ada.com "v=spf1 -all"',
  ])
  assertEquals((await listed(z, z.zone)).length, 3)
  await unwritten(z, recs.slice(0, 2))
  await unwritten(z, recs.slice(0, 2))
  assertEquals(cf.has(), ['MX ada.com mx.example'])
})

test('a service and a certificate record are written in parts and listed as DNS answers them', async () => {
  let cf = cloudflare()
  let id = await zone(cf.account, 'ada.com')
  let recs = [
    {
      type: 'SRV',
      name: '_caldavs._tcp.ada.com',
      content: '0 5 2080 dav.example.net',
    },
    { type: 'CAA', name: 'ada.com', content: '0 issue "pki.goog"' },
  ]
  let { write, list, unwrite } = provider(cf.account)
  await write(id, recs)
  // Cloudflare formats the content of these itself, in its own way.
  for (let r of cf.records.values()) {
    assertEquals('content' in r, false)
    r.content = 'as Cloudflare puts it'
  }
  assertEquals([...cf.records.values()].map((r) => r.data), [
    { priority: 0, weight: 5, port: 2080, target: 'dav.example.net' },
    { flags: 0, tag: 'issue', value: 'pki.goog' },
  ])
  assertEquals(await list(id), recs.map((r) => ({ ...r, ttl: 1 })))
  await write(id, recs)
  assertEquals(cf.records.size, 2)
  await unwrite(id, recs)
  assertEquals(cf.records.size, 0)
})

test('every record of a zone is listed, past one page', async () => {
  let cf = cloudflare()
  let z = cf.at(await zone(cf.account, 'ada.com'))
  for (let i = 0; i < 1001; i++) {
    cf.records.set(`r${i}`, { id: `r${i}`, type: 'A', name: `h${i}.ada.com` })
  }
  assertEquals((await listed(z, z.zone)).length, 1001)
})

test('a scan is asked for, waited on while it finds more, and what it found is added to the zone', async () => {
  let cf = cloudflare()
  let id = await zone(cf.account, 'ada.com')
  let mx = {
    id: 'scan-1',
    type: 'MX',
    name: 'ada.com',
    content: 'mx.old.example',
    priority: 10,
    ttl: 1,
    proxiable: false,
    created_on: '2026-12-22T00:00:00Z',
    meta: {},
  }
  let www = { id: 'scan-2', type: 'A', name: 'www.ada.com', content: '1.2.3.4' }
  // Nothing at the first look, one find at the second, both from the third.
  let waits: number[] = []
  let wait = (ms: number) => {
    waits.push(ms)
    cf.found([[], [mx], [mx, www], [mx, www]][waits.length - 1])
    return Promise.resolve()
  }
  let got = await scanned(cf.account, id, wait)
  assertEquals(waits.length, 4)
  assertEquals(cf.calls.filter((c) => c.includes('/scan/trigger')), [
    `POST /zones/${id}/dns_records/scan/trigger`,
  ])
  assertEquals(cf.has(), ['A www.ada.com 1.2.3.4', 'MX ada.com mx.old.example'])
  assertEquals(got.map((r) => r.type), ['MX', 'A'])
  // What only Cloudflare says of a record is not said back to it.
  let held = [...cf.records.values()].find((r) => r.type == 'MX')!
  assertEquals(Object.keys(held).sort(), [
    'content',
    'id',
    'name',
    'priority',
    'ttl',
    'type',
  ])
  // With nothing found, nothing is asked to be added.
  assertEquals(await accepted(cf.account, id), [])
  assertEquals(cf.calls.at(-1)!.startsWith('GET '), true)
})

test("a zone's DNSSEC is read with its DS record once it has one", async () => {
  let cf = cloudflare()
  let id = await zone(cf.account, 'ada.com')
  assertEquals(await dnssec(cf.account, id), { status: 'disabled' })
  Object.assign(cf.zones.get('ada.com')!, {
    dnssec: 'active',
    ds: 'ada.com. 3600 IN DS 2371 13 2 ABCD',
  })
  assertEquals(await dnssec(cf.account, id), {
    status: 'active',
    ds: 'ada.com. 3600 IN DS 2371 13 2 ABCD',
  })
})

test("a refusal is thrown in Cloudflare's words with its status", async () => {
  let cf = cloudflare()
  let e = await assertRejects(() =>
    standing({ ...cf.account, token: 'wrong' }, 'ada.com')
  )
  assertEquals([(e as Error).message, (e as { status?: number }).status], [
    'cloudflare: no token',
    403,
  ])
})

// domain_connect in one space, through this adapter, on an account that holds
// other spaces' zones.
let holds = (
  cf: ReturnType<typeof cloudflare>,
  name: string,
  status: 'pending' | 'active' | 'moved',
  days: number,
) =>
  cf.zones.set(name, {
    id: `held-${name}`,
    name,
    account: cf.account.account,
    status,
    created_on: new Date(Date.now() - days * 86_400_000).toISOString(),
  })

let connect = async (
  cf: ReturnType<typeof cloudflare>,
  caught: (error: unknown) => void = () => {},
) => {
  let opened = {
    space: { eid: 'a', slug: 'ada' },
    app: null,
    ours: () => null,
    hosts: () => Promise.resolve([]),
    gated: () => null,
    taken: () => Promise.resolve(false),
    reachable: () => {},
    apply: () => Promise.resolve(),
    mail: { place: () => Promise.resolve({ name: 'ada.com', via: 'resend' }) },
    their: () => Promise.resolve(null),
    zones: () => provider(cf.account, () => Promise.resolve()),
    their: () => Promise.resolve(null),
    resolve: () => Promise.resolve({ Status: 0, Answer: [] }),
    connecting: {
      graph: {
        read: () => Promise.resolve([]),
        apply: () => Promise.resolve(),
      },
      sends: () => Promise.resolve(null),
    },
    caught,
  } as unknown as Opened<Named, Named, null>
  let { domain_connect } = runs<Named, Named, null>(null, {
    reach: { domains: () => Promise.resolve(opened) },
  })
  let call = {
    entity: { eid: 'call' },
    call: { args: { hostname: 'ada.com' } },
  }
  return await domain_connect(call, null as unknown as Graph)
}

test('a zone Cloudflare ever activated says so, moved or not', async () => {
  let cf = cloudflare()
  let { standing } = provider(cf.account)
  holds(cf, 'new.com', 'pending', 40)
  holds(cf, 'old.com', 'moved', 40)
  assertEquals((await standing('new.com'))!.activated, undefined)
  assertEquals((await standing('old.com'))!.activated, true)
  cf.zones.get('new.com')!.activated_on = '2026-12-01T00:00:00Z'
  assertEquals((await standing('new.com'))!.activated, true)
})

test("domain_connect leaves other spaces' zones, active or pending past 25 days", async () => {
  let cf = cloudflare()
  holds(cf, 'bea.com', 'pending', 26)
  holds(cf, 'cal.com', 'active', 400)
  await connect(cf)
  assertEquals([...cf.zones.keys()], ['bea.com', 'cal.com', 'ada.com'])
})

test('at its zone limit an account keeps all 50, and the caller and tracker hear', async () => {
  let cf = cloudflare({
    refusing: 'You have exceeded the limit for adding zones. ' +
      'Please activate some zones.',
  })
  let names = Array.from({ length: 50 }, (_, i) => `n${i}.com`)
  for (let [i, name] of names.entries()) {
    holds(cf, name, i < 20 ? 'active' : 'pending', 3)
  }
  let heard: Error[] = []
  let said = await connect(cf, (e) => heard.push(e as Error))
    .catch((e) => e.message)
  assertEquals([...cf.zones.keys()], names)
  assertStringIncludes(String(said), 'still waiting for their nameservers')
  assertEquals(heard.map((e) => e.name), ['Full'])
})
