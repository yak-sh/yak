import { equal, test } from '@yaks/testing'
import type { Answer, Resolve } from './doh.ts'
import { forwarded, forwardingOf, lined, purposeOf } from './setup.ts'

test('each record says what it is for, in one plain sentence', () => {
  equal(
    purposeOf('yaks.app', 'www.ada.com', 'CNAME'),
    'Makes www.ada.com show your yaks.app site.',
  )
  equal(
    purposeOf('yaks.app', 'ada.com', 'CNAME'),
    'Makes ada.com show your yaks.app site.',
  )
  equal(
    purposeOf('yaks.app', 'www.ada.com', 'TXT'),
    'Lets yaks.app confirm that you control www.ada.com.',
  )
})

// DNS holding `answers`, each at its name.
let dns = (...answers: Answer[]): Resolve => (name) =>
  Promise.resolve({
    Status: 0,
    Answer: answers.filter((a) => a.name == name),
  })

let site = {
  type: 'CNAME',
  name: 'www.ada.com',
  value: 'origin.saas.yaks.app',
}

let lines = async (resolve: Resolve, ...records: (typeof site)[]) =>
  (await lined(records, 'yaks.app', 'www.ada.com', resolve))
    .map((r) => r.purpose)

let adds = 'Makes www.ada.com show your yaks.app site.'

test('a name already pointing elsewhere is changed, naming where it points', async () => {
  equal(
    await lines(dns({ name: site.name, type: 5, data: 'ada.com.' }), site),
    [
      'Change the record for www.ada.com from ada.com to origin.saas.yaks.app.',
    ],
  )
})

test('a name holding nothing, or the value asked, gets the record added', async () => {
  equal(await lines(dns(), site), [adds])
  equal(
    await lines(
      dns({ name: site.name, type: 5, data: 'Origin.saas.yaks.app.' }),
      site,
    ),
    [adds],
  )
})

test('a TXT goes beside the TXT its name already holds', async () => {
  let name = '_check.www.ada.com'
  equal(
    await lines(dns({ name, type: 16, data: '"old"' }), {
      type: 'TXT',
      name,
      value: 'new',
    }),
    ['Lets yaks.app confirm that you control www.ada.com.'],
  )
})

// Answers each address with the redirect `to` names for it, else its page.
let web = (to: Record<string, string>): typeof fetch => (input) => {
  let location = to[String(input)]
  return Promise.resolve(
    location
      ? new Response(null, { status: 301, headers: { location } })
      : new Response('page'),
  )
}

test('a domain name is forwarded once its redirects reach www', async () => {
  let at = (to: Record<string, string>) => forwarded('ada.com', web(to))
  equal(await at({ 'http://ada.com/': 'https://www.ada.com/' }), true)
  equal(
    await at({
      'http://ada.com/': 'https://ada.com/',
      'https://ada.com/': 'https://www.ada.com/',
    }),
    true,
  )
  // Its own page, a redirect elsewhere, one to itself, and no answer.
  equal(await at({ 'http://ada.com/': 'https://ada.com/' }), false)
  equal(await at({ 'http://ada.com/': 'https://shop.test/' }), false)
  equal(await at({ 'http://ada.com/': 'http://ada.com/' }), false)
  equal(
    await forwarded('ada.com', () => Promise.reject(new TypeError('refused'))),
    false,
  )
})

test('the forward is written for its DNS provider, and asked only once www is live', async () => {
  let namecheap = () => Promise.resolve({ ns: ['dns1.namecheaphosting.com'] })
  let asked = 0
  let get: typeof fetch = () => {
    asked++
    return Promise.resolve(new Response('page'))
  }
  let waiting = await forwardingOf('ada.com', false, namecheap, get)
  equal([asked, waiting.done, waiting.dns?.title], [0, false, 'Namecheap'])
  equal(waiting.directions.includes('cPanel'), true)
  await forwardingOf('ada.com', true, namecheap, get)
  equal(asked, 1)
})
