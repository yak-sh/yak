// The DNS list groups records in plain words and reads a pasted instruction.
import { equal, test } from '@yaks/testing'
import { dnsGroup, dnsPasted } from './dns.ts'

test('records are grouped by what they do', () => {
  let d = 'oak.test'
  equal(
    [
      { type: 'A', name: d, content: '203.0.113.1' },
      { type: 'CNAME', name: `www.${d}`, content: 'origin.example.net' },
      { type: 'MX', name: d, content: 'mx.example.net', priority: 10 },
      { type: 'TXT', name: d, content: '"v=spf1 -all"' },
      { type: 'TXT', name: `k1._domainkey.${d}`, content: '"v=DKIM1; p=abc"' },
      { type: 'TXT', name: d, content: '"google-site-verification=abc"' },
      { type: 'CNAME', name: `_acme-challenge.${d}`, content: 'x.example.net' },
      { type: 'CAA', name: d, content: '0 issue "letsencrypt.org"' },
    ].map(dnsGroup),
    ['site', 'site', 'email', 'email', 'email', 'proof', 'proof', 'other'],
  )
})

test('what a service says to add fills a record', () => {
  equal(dnsPasted('Add this TXT record: google-site-verification=abc'), {
    type: 'TXT',
    content: 'google-site-verification=abc',
  })
  equal(
    dnsPasted('Type: CNAME\nHost: shop\nValue: shops.example.net\nTTL: 3600'),
    {
      type: 'CNAME',
      name: 'shop',
      content: 'shops.example.net',
      ttl: '3600',
    },
  )
  equal(dnsPasted('@ 3600 IN MX 10 mx.example.net.'), {
    type: 'MX',
    name: '@',
    content: 'mx.example.net.',
    priority: '10',
    ttl: '3600',
  })
  equal(dnsPasted('203.0.113.7'), { type: 'A', content: '203.0.113.7' })
  equal(dnsPasted('please help'), undefined)
})
