import { provider } from '@yaks/bunny/zones'
import type { Rec } from '@yaks/domains'
import type { Resolve } from '@yaks/domains/doh'
import { equal, test, throws } from '@yaks/testing'
import { bunny } from '../bunny/testing.ts'
import { addressed, stoodBy } from './standby.ts'

let hosts: Record<string, string> = {
  'A one.dns.test': '203.0.113.1',
  'AAAA one.dns.test': '2001:db8::1',
  'A two.dns.test': '203.0.113.2',
}
let resolve: Resolve = (name, type) => {
  let data = hosts[`${type} ${name}`]
  return Promise.resolve({
    Status: 0,
    Answer: data ? [{ name, type: type == 'A' ? 1 : 28, data }] : [],
  })
}
let ours: [string, string] = ['ns1.ada.com', 'ns2.ada.com']

test('the copy holds the zone and where our nameservers are', async () => {
  let held: Rec[] = [{ type: 'MX', name: 'ada.com', content: 'mx.test' }]
  let api = bunny()
  await stoodBy({
    from: {
      list: () => Promise.resolve(held),
      write: (_, records) => Promise.resolve(void held.push(...records)),
    },
    id: 'z',
    to: provider({
      key: 'a-key',
      nameservers: ours,
      resolve,
      fetch: api.fetch,
    }),
    domain: 'ada.com',
    addresses: await addressed(resolve, ours, ['one.dns.test', 'two.dns.test']),
  })
  equal(held.length, 4)
  equal(
    api.zone('ada.com')!.Records.map((r) => `${r.Name} ${r.Value}`).sort(),
    [' mx.test', 'ns1 2001:db8::1', 'ns1 203.0.113.1', 'ns2 203.0.113.2'],
  )
})

test('a nameserver DNS gives no address for is not written without one', async () => {
  await throws(() => addressed(resolve, ours, ['one.dns.test', 'gone.test']))
})
