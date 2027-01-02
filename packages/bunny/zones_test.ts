import { equal, test, throws } from '@yaks/testing'
import type { Rec } from '@yaks/domains'
import type { Resolve } from '@yaks/domains/doh'
import type { Standing } from '@yaks/domains/zone'
import { provider } from './zones.ts'
import { bunny } from './testing.ts'

let ours: [string, string] = ['ns1.dns.test', 'ns2.dns.test']

// An account whose domains DNS says are held by `ns`.
let account = (
  { ns = ['ns1.old.test.'], ...held }: { ns?: string[]; taken?: string[] } = {},
) => {
  let api = bunny(held)
  let resolve: Resolve = (name, type) =>
    Promise.resolve({
      Status: 0,
      Answer: type == 'NS' ? ns.map((data) => ({ name, type: 2, data })) : [],
    })
  let a = { key: 'a-key', nameservers: ours, resolve, fetch: api.fetch }
  return { api, a, zones: provider(a) }
}
let made = async (zones: ReturnType<typeof provider>, name = 'ada.com') =>
  await zones.make(name) as Standing

test('a zone is made under our own nameserver names, and found after', async () => {
  let { zones } = account()
  let zone = await made(zones, 'Ada.com.')
  equal(zone.nameservers, ours)
  equal(await zones.standing('ada.com'), zone)
  equal((await zones.make('ada.com') as Standing).id, zone.id)
})

test('a domain is active when DNS names our nameservers, whatever Bunny detected', async () => {
  let waiting = account()
  equal((await made(waiting.zones)).active, false)
  equal(waiting.api.zone('ada.com')!.NameserversDetected, true)
  let half = account({ ns: ['NS1.dns.test.', 'ns1.old.test.'] })
  equal((await made(half.zones)).active, false)
  let switched = account({ ns: ['NS1.dns.test.', 'ns2.dns.test.'] })
  equal((await made(switched.zones)).active, true)
})

test('a domain its registry has switched is active while DNS still answers the old nameservers', async () => {
  let { a } = account()
  let at = (nameservers: string[]) =>
    provider({
      ...a,
      registry: () =>
        Promise.resolve({ nameservers, registrar: 'Porkbun LLC' }),
    })
  let waiting = await made(at(['ns1.old.test']))
  equal([waiting.active, waiting.registrar], [false, 'Porkbun LLC'])
  equal((await made(at(ours))).active, true)
})

test('a zone cut off before it had our nameservers is finished by making it again', async () => {
  let { api, zones } = account()
  await made(zones)
  api.zone('ada.com', { CustomNameserversEnabled: false })
  equal((await zones.standing('ada.com'))!.nameservers, [])
  equal((await made(zones)).nameservers, ours)
})

test('a zone of a longer name is not this domain, and one another account has is held', async () => {
  let { zones } = account({ taken: ['bea.com'] })
  await made(zones, 'nevada.com')
  equal(await zones.standing('ada.com'), undefined)
  equal(await zones.make('bea.com'), { held: true })
})

let records: Rec[] = ([
  { type: 'A', name: 'ada.com', content: '203.0.113.7' },
  { type: 'MX', name: 'ada.com', content: 'mx.example.net', priority: 10 },
  { type: 'TXT', name: 'ada.com', content: '"v=spf1 -all"' },
  { type: 'TXT', name: 'note.ada.com', content: '"a \\"b\\" c"' },
  { type: 'CAA', name: 'ada.com', content: '0 issue "pki.goog"' },
  { type: 'CNAME', name: '*.ada.com', content: 'sites.example.net' },
  {
    type: 'SRV',
    name: '_caldavs._tcp.ada.com',
    content: '0 5 2080 dav.example.net',
  },
] as Rec[]).map((r) => ({ ttl: 300, ...r }))

test('each type of record is listed as DNS answers it, and written once', async () => {
  let { api, zones } = account()
  let { id } = await made(zones)
  await zones.write(id, records)
  await zones.write(id, records)
  equal(await zones.list(id), records)
  let held = api.zone('ada.com')!.Records
  equal(held.find((r) => r.Type == 3)!.Value, 'v=spf1 -all')
  equal(held.map((r) => r.Name), [
    '',
    '',
    '',
    'note',
    '',
    '*',
    '_caldavs._tcp',
  ])
})

test('a key in several strings is kept as one text', async () => {
  let { api, zones } = account()
  let { id } = await made(zones)
  let key = { type: 'TXT', name: 'k1._domainkey.ada.com' }
  await zones.write(id, [{ ...key, content: '"v=DKIM1; p=ab" "cd"' }])
  await zones.write(id, [{ ...key, content: '"v=DKIM1; p=abcd"' }])
  equal(api.zone('ada.com')!.Records.map((r) => r.Value), ['v=DKIM1; p=abcd'])
})

test('only the records named are removed, and removing again does nothing', async () => {
  let { zones } = account()
  let { id } = await made(zones)
  await zones.write(id, records)
  await zones.unwrite(id, records.slice(0, 3))
  await zones.unwrite(id, records.slice(0, 3))
  equal(await zones.list(id), records.slice(3))
  await zones.remove(id)
  await zones.remove(id)
  equal(await zones.standing('ada.com'), undefined)
})

test('a write whose answer was lost is not made twice', async () => {
  let { api, a } = account()
  let lost = false
  let zones = provider({
    ...a,
    fetch: (async (input: string, init: RequestInit) => {
      let r = await api.fetch(input, init)
      if (init.method != 'PUT' || lost) return r
      lost = true
      throw new TypeError('connection closed before message completed')
    }) as typeof fetch,
  })
  let { id } = await made(zones)
  await zones.write(id, records.slice(0, 2))
  equal(await zones.list(id), records.slice(0, 2))
})

test("a refusal is thrown in Bunny's words", async () => {
  let { zones } = account()
  let { id } = await made(zones)
  let at = { name: 'www.ada.com' }
  await zones.write(id, [{ ...at, type: 'A', content: '203.0.113.7' }])
  let e = await throws(() =>
    zones.write(id, [{ ...at, type: 'CNAME', content: 'origin.test' }])
  )
  equal((e as Error).message, 'bunny: A CNAME record must be alone.')
})
