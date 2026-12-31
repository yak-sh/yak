import { equal, test } from '@yaks/testing'
import { allowed, held, sent } from './mod.ts'

// A host whose list and kept copy are what a test says, a thrower failing.
let host = (list: () => unknown, copy?: unknown) => {
  let kept: unknown[] = []
  let failed: string[] = []
  let names = held({
    fetch: async () => await list(),
    read: () => Promise.resolve(copy),
    keep: (all) => Promise.resolve(void kept.push(all)),
    failed: (e) => void failed.push((e as Error).message),
  })
  return { names, kept, failed }
}
let ada = { 'ada.com': 'www.ada.com' }
let down = () => {
  throw new Error('down')
}

test('a visitor is sent on with path and query kept', async () => {
  let { names } = host(() => ada)
  await names.refresh()
  let at = (url: string) => sent(new Request(url), names.to)
  let went = at('http://ada.com/a%20b/c/?q=%2Fz&y=2')
  equal([went.status, went.headers.get('location')], [
    307,
    'https://www.ada.com/a%20b/c/?q=%2Fz&y=2',
  ])
  equal(
    at('https://ada.com//evil.test/x').headers.get('location'),
    'https://www.ada.com//evil.test/x',
  )
  equal(at('https://bea.com/').status, 404)
  equal(at('https://constructor/').status, 404)
})

test('a certificate is allowed only for a name on the list', async () => {
  let { names } = host(() => ada)
  await names.refresh()
  let ask = (name: string) =>
    allowed(new Request(`http://localhost/ask?domain=${name}`), names.to).status
  equal([ask('ada.com'), ask('www.ada.com'), ask('')], [200, 404, 404])
})

test('the kept copy answers while the list cannot be had', async () => {
  let { names, failed } = host(down, ada)
  await names.load()
  await names.refresh()
  equal(names.to('Ada.com.'), 'www.ada.com')
  equal(failed, ['down'])
})

test('a list that is empty, malformed or goes round changes nothing', async () => {
  for (
    let bad of [{}, [], null, { 'ada.com': 'ada.com' }, { 'a.com': 'x/y' }, {
      'ada.com': 'bea.com',
      'bea.com': 'ada.com',
    }]
  ) {
    let { names, kept, failed } = host(() => bad, ada)
    await names.load()
    await names.refresh()
    equal([names.to('ada.com'), kept, failed.length], ['www.ada.com', [], 1])
  }
})

test('a list is kept when it changes, and only then', async () => {
  let list: Record<string, string> = ada
  let { names, kept } = host(() => list)
  await names.refresh()
  await names.refresh()
  list = { 'bea.com': 'www.bea.com' }
  await names.refresh()
  equal(kept, [ada, { 'bea.com': 'www.bea.com' }])
  equal(names.to('ada.com'), undefined)
})

// A browser that holds the permanent redirects it was once answered, by exact
// URL, and the cookies of each name. `url` is where a visit ends, or null where
// it goes round.
let browser = (
  remembered: Record<string, string>,
  answer: (req: Request) => Response,
) => {
  let jar: Record<string, string> = {}
  return (url: string) => {
    for (let hops = 0; hops < 20; hops++) {
      let host = new URL(url).hostname
      if (remembered[url]) {
        url = remembered[url]
        continue
      }
      if (host == 'www.ada.com') return url
      let r = answer(
        new Request(url, { headers: jar[host] ? { cookie: jar[host] } : {} }),
      )
      let cookie = r.headers.get('set-cookie')
      if (cookie) jar[host] = cookie.split(';')[0]
      let next = r.headers.get('location')!
      if (r.status == 301 || r.status == 308) remembered[url] = next
      url = next
    }
    return null
  }
}

test('a browser that remembers www sent to the bare name still arrives', () => {
  let time = 1000
  let visit = browser({
    'https://www.ada.com/menu?day=2': 'https://ada.com/menu?day=2',
    // A mark used while the old site still answered at www.
    'https://www.ada.com/menu?day=2&yak-again=rs':
      'https://ada.com/menu?day=2&yak-again=rs',
  }, (req) => sent(req, (n) => ada[n as 'ada.com'], { now: () => time++ }))
  equal(
    visit('https://www.ada.com/menu?day=2'),
    'https://www.ada.com/menu?day=2&yak-again=rt',
  )
  equal(
    visit('https://ada.com/other')?.split('?')[0],
    'https://www.ada.com/other',
  )
})
