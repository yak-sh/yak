// DNS previews and writes against a provider that can fail partway through.
import type { Bundle } from '@yaks/graph'
import { equal, test, throws } from '@yaks/testing'
import {
  dnsApply,
  dnsDelta,
  type DnsPorts,
  dnsPreview,
  dnsRecord,
  dnsWarnings,
} from './dns.ts'
import type { Rec } from './mod.ts'

let domain = 'oak.test'
let site = dnsRecord(domain, {
  type: 'A',
  name: 'shop',
  content: '192.0.2.3',
  ttl: 300,
})
let shop = dnsRecord(domain, {
  type: 'CNAME',
  name: 'shop',
  content: 'shops.example.net.',
})
let txt = dnsRecord(domain, {
  type: 'TXT',
  name: '@',
  content: 'google-site-verification=ABC',
})
let zone = { entity: { eid: 'zone' }, domain_zone: {} }

let fixture = () => {
  let rows = new Map<string, Bundle>([['zone', zone]])
  let held = [site, txt]
  let fail = false
  let apply = (bs: Bundle[]) =>
    Promise.resolve(bs.forEach((b) => {
      rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
    }))
  let p: DnsPorts = {
    domain,
    zone: 'zone',
    id: 'provider',
    copy: true,
    apply,
    graph: {
      read: (q) =>
        Promise.resolve(
          String(q).includes('.entity.eid=zone')
            ? [rows.get('zone')!]
            : String(q).includes('.entity.eid=')
            ? [...rows.values()].filter((r) =>
              r.domain_dns_change && String(q).includes(r.entity.eid)
            )
            : [...rows.values()].filter((r) => r.dns_applied),
        ),
      apply,
    },
    provider: {
      list: () => Promise.resolve(held),
      write: (id, set) => {
        equal(id, 'provider')
        if (fail && set.includes(shop)) {
          return Promise.reject(new Error('provider failed'))
        }
        held = [...held, ...set.filter((r) => !held.includes(r))]
        return Promise.resolve()
      },
      unwrite: (_, set) => {
        held = held.filter((r) => !set.includes(r))
        return Promise.resolve()
      },
    },
  }
  return {
    p,
    records: () => held,
    moved: (r: Rec) => held = [...held, r],
    fail: () => fail = true,
  }
}

let review = (p: DnsPorts) => dnsPreview(p, { add: [shop], drop: [site] })

test('a DNS preview changes nothing, applying keeps a copy, and undo restores the old record including TTL', async () => {
  let { p, records } = fixture()
  let { preview } = await review(p)
  equal(records(), [site, txt])
  equal(dnsWarnings(preview!.change).length, 1)
  await dnsApply(p, preview!.id)
  equal(records(), [txt, shop])
  let [row] = await p.graph.read('.entity.eid=zone' as never)
  equal(row.domain_zone, {
    records: [txt, shop],
    manual_sites: ['shop.oak.test'],
  })
  let undone = await dnsPreview(p, { add: [], drop: [] }, preview!.id)
  await dnsApply(p, undone.preview!.id)
  equal(records(), [txt, site])
})

test('a DNS preview refuses to overwrite records changed since review', async () => {
  let { p, moved, records } = fixture()
  let { preview } = await review(p)
  let later = { ...txt, content: '"later"' }
  moved(later)
  await throws(() => dnsApply(p, preview!.id))
  equal(records(), [site, txt, later])
})

test('a refused replacement restores the removed record', async () => {
  let { p, fail, records } = fixture()
  let { preview } = await review(p)
  fail()
  await throws(() => dnsApply(p, preview!.id))
  equal(records(), [txt, site])
})

test('adding a CNAME does not silently discard a website record', async () => {
  await throws(() => dnsDelta([site], { add: [shop], drop: [] }))
  equal(dnsDelta([site], { add: [shop], drop: [site] }), {
    add: [shop],
    drop: [site],
  })
})
