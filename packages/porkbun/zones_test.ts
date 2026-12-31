import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import type { Resolve } from '@yaks/domains/doh'
import { porkbun } from './testing.ts'
import { provider, Refused } from './zones.ts'

let ns = 'maceio.ns.porkbun.com.'

let world = (opts: Parameters<typeof porkbun>[0] = {}, data = ns) => {
  let resolve: Resolve = (name) =>
    Promise.resolve({ Status: 0, Answer: [{ name, type: 2, data }] })
  let at = porkbun(opts)
  at.hold('ada.com', [
    { name: 'ada.com', type: 'MX', content: 'mx.b.net', prio: '10' },
    { name: 'ada.com', type: 'TXT', content: 'v=spf1 -all', prio: '0' },
    {
      name: '_imaps._tcp.ada.com',
      type: 'SRV',
      content: '5 993 b.net',
      prio: '1',
    },
  ])
  let zones = provider({
    resolve,
    send: (req) => {
      req.headers.set('X-API-Key', 'pk1_a')
      req.headers.set('X-Secret-API-Key', 'sk1_a')
      return at.handle(req)
    },
  })
  return { at, zones }
}
let shown = (rows: { type: string; name: string; content: string }[]) =>
  rows.map((r) => `${r.type} ${r.name} ${r.content}`)

test('a zone lists what its owner keeps, as DNS answers it', async () => {
  let { zones } = world()
  equal(await zones.list('ada.com'), [
    { type: 'MX', name: 'ada.com', content: 'mx.b.net', priority: 10 },
    { type: 'TXT', name: 'ada.com', content: '"v=spf1 -all"' },
    { type: 'SRV', name: '_imaps._tcp.ada.com', content: '1 5 993 b.net' },
  ])
})

test('records are added once beside what is there, and only the ones named are removed', async () => {
  let { at, zones } = world()
  let before = shown(at.domain('ada.com')!.records)
  let ours = [
    { type: 'A', name: 'ada.com', content: '198.51.100.9' },
    { type: 'CNAME', name: 'www.ada.com', content: 'origin.x.test' },
    { type: 'TXT', name: '_proof.ada.com', content: '"one"' },
  ]
  await zones.write('ada.com', ours)
  await zones.write('ada.com', ours)
  equal(shown(at.domain('ada.com')!.records), [
    ...before,
    'A ada.com 198.51.100.9',
    'CNAME www.ada.com origin.x.test',
    'TXT _proof.ada.com one',
  ])
  await zones.unwrite('ada.com', ours)
  await zones.unwrite('ada.com', ours)
  equal(shown(at.domain('ada.com')!.records), before)
})

test('its owner keeps the zone', async () => {
  let { at, zones } = world()
  await assertRejects(() => zones.remove('ada.com'))
  equal(at.domain('ada.com')!.records.length, 5)
})

test('a domain outside the account has no zone', async () => {
  let { zones } = world()
  equal(await zones.standing('other.com'), undefined)
  let zone = await zones.standing('Ada.com.')
  equal([zone?.id, zone?.active, zone?.registrar], ['ada.com', true, 'Porkbun'])
})

test('a domain just moved to Porkbun is active while DNS still answers its old nameservers', async () => {
  let old = 'ada.ns.cloudflare.com.'
  let { at, zones } = world({}, old)
  equal((await zones.standing('ada.com'))?.active, false)
  at.domain('ada.com')!.ns = [
    'curitiba.ns.porkbun.com',
    'maceio.ns.porkbun.com',
  ]
  equal((await zones.standing('ada.com'))?.active, true)
})

test('the account says whose it is, its domains, and which are closed to the API', async () => {
  let { at, zones } = world()
  at.hold('shut.com', [], { apiAccess: 0 })
  equal((await zones.who()).account, 'ada')
  equal(await zones.domains(), ['ada.com', 'shut.com'])
  equal((await zones.owned('ada.com'))?.open, true)
  equal((await zones.owned('shut.com'))?.open, false)
  let e = await assertRejects(() => zones.list('shut.com'), Refused)
  equal(e.code, 'API_ACCESS_DISABLED')
})

test('nameservers change only with a key given domains', async () => {
  let { zones } = world()
  let e = await assertRejects(
    () => zones.point('ada.com', ['ns1.x.test', 'ns2.x.test']),
    Refused,
  )
  equal(e.code, 'INSUFFICIENT_SCOPE')
  let full = world({ scopes: ['read', 'dns', 'domains'] })
  await full.zones.point('ada.com', ['ns1.x.test.', 'ns2.x.test'])
  equal(full.at.domain('ada.com')!.ns, ['ns1.x.test', 'ns2.x.test'])
})
