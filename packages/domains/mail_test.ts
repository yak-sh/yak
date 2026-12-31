import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { matcher } from '@yaks/match'
import { CallError } from '@yaks/tools/errors'
import { loadVocab } from '@yaks/vocab'
import type { Line, MailDomain } from './attach.ts'
import { type MailReach, published, turned } from './mail.ts'
import type { Rec } from './mod.ts'
import { needs, usesOf } from './setup.ts'
import { domainsDoc } from './vocab.ts'
import type { Zones } from './zone.ts'

let vocab = loadVocab([
  domainsDoc,
  { $defs: { trashed: { component: true, type: 'object' } } },
])

// ada.com with its DNS answered here, holding `records`, and a mail provider.
let world = (
  records: Rec[],
  mail: MailDomain | null = null,
  theirs = false,
) => {
  let rows: Bundle[] = [{
    entity: { eid: 'z' },
    domain_zone: { name: 'ada.com', space: 's' },
  }]
  let row = { eid: 'h', name: 'ada.com', mail }
  let w = { records, row, removed: [] as string[] }
  let zones = {
    standing: () =>
      Promise.resolve({ id: 'z', active: true, nameservers: [], theirs }),
    list: () => Promise.resolve([...w.records]),
    write: (_, more) => Promise.resolve(void w.records.push(...more)),
    unwrite: (_, gone) => {
      w.records = w.records.filter((r) => !gone.includes(r))
      return Promise.resolve()
    },
  } as Partial<Zones> as Zones
  let held = (m: MailDomain) => {
    let at = m.name
    let all: Line[] = [
      { type: 'TXT', name: `resend._domainkey.${at}`, value: 'p=key' },
      { type: 'MX', name: `send.${at}`, value: 'bounce.test', priority: 10 },
      { type: 'MX', name: at, value: 'in.test', priority: 10 },
      ...m.dmarc
        ? [{ type: 'TXT', name: `_dmarc.${at}`, value: 'v=DMARC1; p=none' }]
        : [],
    ]
    return Promise.resolve({
      records: all.filter((r) => needs(at, r, usesOf(m))),
    })
  }
  let reach: MailReach = {
    place: (host, taken) =>
      Promise.resolve({ name: taken ? `mail.${host}` : host, via: 'post' }),
    elsewhere: () => Promise.resolve(undefined),
    setUp: held,
    read: held,
    remove: (m) => Promise.resolve(void w.removed.push(m!.name)),
  }
  let at = {
    graph: {
      read: (q: Parameters<typeof matcher>[0]) =>
        Promise.resolve(matcher(q, vocab)(rows)),
      apply: () => Promise.resolve([]),
    },
    zones: () => zones,
  }
  let turn = (want: { send?: boolean; receive?: boolean }) =>
    turned(
      {
        ...at,
        mail: reach,
        resolve: () => Promise.resolve({ Status: 0 }),
        apply: ([b]) => {
          row.mail = b.mail_domain as MailDomain | null
          return Promise.resolve()
        },
      } as Parameters<typeof turned>[0],
      row,
      's',
      want,
    )
  let names = () => w.records.map((r) => `${r.type} ${r.name}`)
  return { w, at, turn, names }
}

let spf: Rec = { type: 'TXT', name: 'ada.com', content: 'v=spf1 ~all' }
let theirMx: Rec = { type: 'MX', name: 'ada.com', content: 'mx.fastmail.com' }

test('each email choice writes its own records, and off again removes only those', async () => {
  let { w, turn, names } = world([spf])
  await turn({ receive: true })
  let receiving = ['TXT ada.com', 'TXT resend._domainkey.ada.com', 'MX ada.com']
  equal(names(), receiving)
  let on = await turn({ send: true })
  equal(on.added.map((r) => r.name), ['send.ada.com', '_dmarc.ada.com'])
  equal(on.ours, true)
  await turn({ send: false })
  equal(names(), receiving)
  equal(w.removed, [])
  await turn({ receive: false })
  equal(names(), ['TXT ada.com'])
  equal([w.row.mail, w.removed], [null, ['ada.com']])
})

test('email a domain has elsewhere is left alone', async () => {
  let beside = world([theirMx])
  equal((await beside.turn({ receive: true })).at, 'mail.ada.com')
  equal(beside.names().slice(0, 1), ['MX ada.com'])
  equal(beside.w.records[0], theirMx)

  let only = { name: 'ada.com', via: 'post', receives: false }
  let taken = world([theirMx], only)
  await assertRejects(
    () => taken.turn({ receive: true }),
    CallError,
    'already goes to mx.fastmail.com',
  )
  equal([taken.w.records, taken.w.row.mail], [[theirMx], only])
})

test('a DMARC policy the domain has is kept, and none is added', async () => {
  let own = {
    type: 'TXT',
    name: '_dmarc.ada.com',
    content: 'v=DMARC1; p=reject',
  }
  let { turn, w } = world([own])
  await turn({ send: true })
  equal(w.records.filter((r) => r.name == own.name), [own])
  await turn({ send: false })
  equal(w.records, [own])
})

test('nothing is written in an owner’s own zone before they agree', async () => {
  let { turn, w } = world([spf], null, true)
  await assertRejects(() => turn({ send: true }), CallError, 'Agree to')
  equal(w.records, [spf])
})

test('records answered late are written only for what is still on', async () => {
  let { at, names } = world([])
  let mail = { name: 'ada.com', via: 'post', sends: false }
  await published(at as Parameters<typeof published>[0], {
    host: 'ada.com',
    space: 's',
    mail,
  }, [
    { type: 'MX', name: 'send.ada.com', value: 'bounce.test' },
    { type: 'MX', name: 'ada.com', value: 'in.test' },
  ])
  equal(names(), ['MX ada.com'])
})
