import type { DomainRecord, MailDomains } from '@yaks/host/senders'
import { MailPending } from '@yaks/host/senders'
import { equal, test, throws } from '@yaks/testing'
import { attached, mailHost, type Owner, subdomains } from './domains.ts'

let provider = (over: Partial<MailDomains> = {}) => {
  let calls: string[] = [], held = new Set<string>()
  let records = (name: string): DomainRecord[] => [
    { type: 'MX', name, value: 'in.example', arrived: false },
  ]
  let domains: MailDomains = {
    setup: (name) => {
      calls.push(`setup ${name}`)
      held.add(name)
      return Promise.resolve({ name, records: records(name) })
    },
    read: (name) => {
      calls.push(`read ${name}`)
      return Promise.resolve(
        held.has(name) ? { name, records: records(name) } : undefined,
      )
    },
    remove: (name) => {
      calls.push(`remove ${name}`)
      held.delete(name)
      return Promise.resolve()
    },
    ...over,
  }
  return { calls, domains }
}

test('mail goes beside the mail a domain takes, and below an apex', async () => {
  let mx = { Status: 0, Answer: [{ name: 'a', type: 15, data: '1 mx' }] }
  equal(await mailHost(() => Promise.resolve(mx), 'ada.com'), 'mail.ada.com')
  equal(
    await mailHost(() => Promise.resolve({ Status: 0 }), 'ada.com'),
    'ada.com',
  )
})

test('an attached domain says why it has no records instead of rejecting', async () => {
  let caught: string[] = []
  let over: Partial<MailDomains> = {}
  let mail = attached({
    provider: () => Promise.resolve(provider(over).domains),
    via: 'post',
    caught: (_, about) => caught.push(about.request),
    resolve: () => Promise.reject(new Error('DNS is out')),
  })
  let at = { name: 'ada.com', via: 'post' }
  equal(await mail.place('ada.com'), { name: 'mail.ada.com', via: 'post' })
  equal((await mail.setUp(at)).records.length, 1)
  equal(await mail.read(at), { records: [], absent: true })
  over.setup = () => Promise.reject(new MailPending('soon'))
  equal(await mail.setUp(at), { records: [], waiting: 'soon' })
  over.setup = () => Promise.reject(new Error('refused'))
  equal(await mail.setUp(at), { records: [], failed: 'refused' })
  over.waiting = () => 'no key'
  equal(await mail.setUp(at), { records: [], waiting: 'no key' })
  equal(caught, ['mail host', 'mail domain'])
})

let desk = (over: Partial<MailDomains> = {}, holders: Owner[] = []) => {
  let { calls, domains } = provider(over)
  let caught: unknown[] = []
  let mail = subdomains<Owner>({
    provider: () => Promise.resolve(domains),
    via: 'post',
    caught: (why) => caught.push(why),
    domain: 'books.example',
    dns: {
      publish: (name) => Promise.resolve(void calls.push(`publish ${name}`)),
      withdraw: (name) => Promise.resolve(void calls.push(`withdraw ${name}`)),
    },
    entitled: (o) => o.eid != 'free',
    holder: (slug) =>
      Promise.resolve(holders.find((o) => o.slug == slug) ?? null),
    save: (o, m) => {
      calls.push(`save ${m.name}`)
      return Promise.resolve(o.mail = m)
    },
  })
  return { calls, caught, mail }
}
let owner = (slug: string, slugs: string[] = []): Owner => ({
  eid: slug,
  slug,
  slugs,
})

test('the first use of mail sets a subdomain up once', async () => {
  let { calls, mail } = desk(), ada = owner('ada')
  await Promise.all([mail.used(ada), mail.used(ada)])
  await mail.used(ada)
  await mail.used(owner('free'))
  equal(
    calls,
    ['setup', 'publish', 'save', 'read'].map((c) => `${c} ada.books.example`),
  )
})

test('a pending setup is silent, any other failure reported, both tried again', async () => {
  let why: Error = new MailPending('soon')
  let { caught, mail } = desk({ setup: () => Promise.reject(why) })
  await mail.used(owner('bea'))
  equal(caught, [])
  why = new Error('refused')
  await mail.used(owner('bea'))
  equal(caught, [why])
})

test('records answered later go to the place holding the name', async () => {
  let { calls, mail } = desk({}, [owner('cy'), owner('free')])
  for (
    let name of [
      'cy.books.example',
      'free.books.example',
      'a.cy.books.example',
      'cy.example',
    ]
  ) await mail.publish(name, [])
  equal(calls, ['publish cy.books.example', 'save cy.books.example'])
})

test('removal takes each former name nobody else holds, records first', async () => {
  let { calls, mail } = desk({}, [owner('taken')])
  let dee = owner('dee', ['was', 'taken'])
  await mail.remove(dee)
  equal(calls, [])
  dee.mail = { name: 'dee.books.example', via: 'post' }
  await mail.remove(dee)
  equal(
    calls,
    ['dee', 'was'].flatMap((s) =>
      ['read', 'withdraw', 'remove'].map((c) => `${c} ${s}.books.example`)
    ),
  )
  let refused = desk({ remove: () => Promise.reject(new Error('refused')) })
  await throws(() => refused.mail.remove(dee), 'refused')
})
