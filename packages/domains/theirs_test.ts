import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { matcher } from '@yaks/match'
import { CallError } from '@yaks/tools/errors'
import { loadVocab } from '@yaks/vocab'
import type { Rec } from './mod.ts'
import { claimed, handedOver, type Ledger, theirs } from './theirs.ts'
import { domainsDoc } from './vocab.ts'
import type { Zones } from './zone.ts'

let vocab = loadVocab([
  domainsDoc,
  { $defs: { trashed: { component: true, type: 'object' } } },
])

let mx: Rec = {
  type: 'MX',
  name: 'ada.com',
  content: 'mx.b.net',
  priority: 10,
}
let old: Rec = { type: 'A', name: 'ada.com', content: '203.0.113.7' }
let shop: Rec = { type: 'CNAME', name: 'shop.ada.com', content: 'shop.b.net' }
let bare: Rec = { type: 'A', name: 'ada.com', content: '198.51.100.9' }
let www: Rec = { type: 'CNAME', name: 'www.ada.com', content: 'origin.x.test' }

// ada.com in its owner's account, holding mail, a shop and the old site.
let world = ({ active = true }: { active?: boolean } = {}) => {
  let records = [mx, old, shop]
  let rows: Bundle[] = []
  let raw: Zones = {
    standing: (name) =>
      Promise.resolve(
        name == 'ada.com' ? { id: name, active, nameservers: [] } : undefined,
      ),
    make: () => Promise.reject(new Error('made')),
    remove: () => Promise.reject(new Error('removed')),
    scan: () => Promise.resolve(),
    list: () => Promise.resolve([...records]),
    write: (_, more) => Promise.resolve(void (records = [...records, ...more])),
    unwrite: (_, gone) => {
      let out = new Set(gone.map((r) => `${r.type} ${r.name} ${r.content}`))
      records = records.filter((r) =>
        !out.has(`${r.type} ${r.name} ${r.content}`)
      )
      return Promise.resolve()
    },
  }
  let graph = {
    read: (q: Parameters<typeof matcher>[0]) =>
      Promise.resolve(matcher(q, vocab)(rows)),
    apply: (bundles: Bundle[]) => {
      for (let { entity, ...comps } of bundles) {
        let row = rows.find((r) => r.entity.eid == entity.eid) ??
          rows[rows.push({ entity }) - 1]
        for (let [name, comp] of Object.entries(comps)) {
          if (comp === null) delete row[name]
          else row[name] = { ...row[name] as object, ...comp as object }
        }
      }
      return Promise.resolve()
    },
  }
  let zones = theirs(raw, {
    read: () => Promise.resolve((rows[0]?.domain_zone ?? {}) as Ledger),
    keep: (next) =>
      graph.apply([{ entity: rows[0].entity, domain_zone: next }]),
  })
  let claim = (confirmed = false, space = 'space-a') =>
    claimed({ zones, graph }, {
      name: 'ada.com',
      space,
      where: { provider: 'porkbun', connection: 'c-1' },
      confirmed,
    })
  let moved = async () => {
    await claim()
    await claim(true)
    await zones.unwrite('ada.com', [old])
    await zones.write('ada.com', [bare, www])
  }
  return { zones, graph, claim, moved, records: () => records, rows }
}

test('nothing is written until the owner agrees to what they were shown', async () => {
  let w = world()
  // The first call shows the records, so it cannot also agree to them.
  equal(await w.claim(true), false)
  await assertRejects(() => w.zones.write('ada.com', [www]), CallError)
  await assertRejects(() => w.zones.unwrite('ada.com', [old]), CallError)
  equal(w.records(), [mx, old, shop])
  equal(await w.claim(true), true)
  await w.zones.write('ada.com', [www])
  equal(w.records(), [mx, old, shop, www])
})

test('releasing a domain takes out only our records and puts back what they replaced', async () => {
  let w = world()
  await w.moved()
  equal(w.records(), [mx, shop, bare, www])
  await w.zones.remove('ada.com')
  equal(w.records(), [mx, shop, old])
})

test('a record already there is never counted as ours', async () => {
  let w = world()
  await w.claim()
  await w.claim(true)
  await w.zones.write('ada.com', [mx, www])
  await w.zones.remove('ada.com')
  equal(w.records(), [mx, old, shop])
})

test('releasing one name leaves the other serving', async () => {
  let w = world()
  await w.moved()
  await w.zones.leave!('ada.com', 'ada.com')
  equal(w.records(), [mx, shop, www, old])
})

test('a name its owner has pointed elsewhere since keeps that', async () => {
  let w = world()
  await w.moved()
  let theirNew = { ...old, content: '203.0.113.50' }
  w.records().splice(w.records().indexOf(bare), 1, theirNew)
  await w.zones.remove('ada.com')
  equal(w.records(), [mx, shop, theirNew])
})

test('a domain is claimed by one space, and only where its DNS is the account’s', async () => {
  let w = world()
  await w.claim()
  await assertRejects(() => w.claim(false, 'space-b'), CallError)
  let away = world({ active: false })
  await assertRejects(() => away.claim(), CallError)
  equal(away.rows, [])
})

// A zone of the host's, which refuses records of the type `refuses`.
let hosted = (refuses = '') => {
  let held: Rec[] = []
  let zone = { id: 'z', active: false, nameservers: ['ns1.x.test'] }
  let zones: Zones = {
    standing: () => Promise.resolve(zone),
    make: () => Promise.resolve(zone),
    remove: () => Promise.resolve(),
    scan: () => Promise.resolve(),
    list: () => Promise.resolve([...held]),
    write: (_, more) =>
      more.some((r) => r.type == refuses)
        ? Promise.reject(new Error('refused'))
        : Promise.resolve(void held.push(...more)),
    unwrite: () => Promise.resolve(),
  }
  return { zones, held }
}

test('a domain handed over takes every record along and waits to be agreed to again', async () => {
  let w = world(), to = hosted()
  await w.moved()
  let before = w.records()
  await handedOver(w, { provider: 'x', zones: to.zones }, {
    name: 'ada.com',
    space: 'space-a',
  })
  equal(to.held, before)
  equal(w.records(), before)
  let { provider, connection, confirmed } = w.rows[0].domain_zone as Record<
    string,
    unknown
  >
  equal([provider, connection, confirmed], ['x', null, null])
})

test('a record that cannot be copied leaves the domain where it was', async () => {
  let w = world(), to = hosted('MX')
  await w.moved()
  await assertRejects(() =>
    handedOver(w, { provider: 'x', zones: to.zones }, {
      name: 'ada.com',
      space: 'space-a',
    })
  )
  equal((w.rows[0].domain_zone as { provider: string }).provider, 'porkbun')
})
