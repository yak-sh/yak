// A standby copy of a zone (@yaks/domains/mirror), kept at Bunny.
import { equal, ok, test, throws } from '@yaks/testing'
import type { Rec } from '@yaks/domains'
import { mirrored } from '@yaks/domains/mirror'
import { bunny } from './testing.ts'
import { provider } from './zones.ts'

let standby = (ns = 'finley.ns.cloudflare.com.') => {
  let api = bunny()
  let zones = provider({
    key: 'a-key',
    nameservers: ['ns1.ada.com', 'ns2.ada.com'],
    resolve: (name, type) =>
      Promise.resolve({
        Status: 0,
        Answer: type == 'NS' ? [{ name, type: 2, data: ns }] : [],
      }),
    fetch: api.fetch,
  })
  let held = () =>
    api.zone('ada.com')!.Records.map((r) => `${r.Type} ${r.Name} ${r.Value}`)
      .sort()
  return { api, zones, held }
}

// As Cloudflare lists them.
let records: Rec[] = [
  { type: 'AAAA', name: 'ada.com', content: '100::', proxied: true, ttl: 1 },
  { type: 'CNAME', name: 'www.ada.com', content: 'ada.com', ttl: 1 },
  { type: 'MX', name: 'ada.com', content: 'mx.test', priority: 10, ttl: 300 },
  { type: 'TXT', name: 'ada.com', content: '"v=spf1 ~all"', ttl: 1 },
  { type: 'NS', name: 'ada.com', content: 'finley.ns.cloudflare.com' },
  { type: 'A', name: 'ns1.ada.com', content: '203.0.113.1' },
]

test('a copy is made whole, and a second pass writes nothing', async () => {
  let { api, zones, held } = standby()
  equal((await mirrored(zones, 'ada.com', records)).wrote.length, 5)
  equal(held(), [
    '0 ns1 203.0.113.1',
    '1  100::',
    '2 www ada.com',
    '3  v=spf1 ~all',
    '4  mx.test',
  ])
  ok(api.zone('ada.com')!.Records.every((r) => r.Ttl != 1))
  equal(await mirrored(zones, 'ada.com', records), {
    live: false,
    wrote: [],
    removed: [],
  })
})

test('a record changed or gone at the source is changed or gone in the copy', async () => {
  let { zones, held } = standby()
  await mirrored(zones, 'ada.com', records)
  await mirrored(zones, 'ada.com', [
    { type: 'CNAME', name: 'www.ada.com', content: 'new.test' },
  ])
  equal(held(), ['2 www new.test'])
})

test('a copy the domain now uses is left as it is', async () => {
  let { zones, held } = standby('ns1.ada.com.')
  equal((await mirrored(zones, 'ada.com', records)).live, true)
  equal(held(), [])
})

test("a copy reached by the provider's own nameservers is in use too", async () => {
  let { zones, held } = standby('kiki.bunny.net.')
  equal((await mirrored(zones, 'ada.com', records)).live, true)
  equal(held(), [])
})

test('an empty read of the source does not empty the copy', async () => {
  let { zones, held } = standby()
  await mirrored(zones, 'ada.com', records)
  await throws(() => mirrored(zones, 'ada.com', []))
  equal(held().length, 5)
})

test('a record the provider refuses is reported once the rest are written', async () => {
  let { zones, held } = standby()
  await throws(() =>
    mirrored(zones, 'ada.com', [
      { type: 'LOC', name: 'ada.com', content: 'nowhere' },
      ...records,
    ])
  )
  equal(held().length, 5)
})
