// A stranger signs in on an app's own page at the business's own domain
// (@yaks/platform/signin-page, D-523): the address, the code from the letter,
// then `me()` on that host, with nothing asked of yaks.app. The same page on
// the space's address, and the letter's link spent on the host that asked.
import { line } from '@yaks/query'
import { cleanup, equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { connector, fresh, letter, signIn, unique } from './probe.ts'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'

let env!: Env
let k = await fresh({}, (value) => env = value)
cleanup(() => k.stop())
let owner = await signIn(k), agent = connector(k, owner.cookie)
let app = unique('books')
await agent.tool('app_new', { slug: app, title: 'Bound Books' })
await agent.tool('app_files', {
  app,
  files: [{ path: 'index.html', content: '<h1>Order</h1>' }],
})
await agent.tool('app_deploy', { app })
await agent.tool('app_set', {
  app,
  signin_lead: 'Sign in to see your books.',
  theme_color: '#123456',
})
let [row] = await meta(env).query(line`.app.slug=${app}`)
let shop = `${unique('shop')}.example`
await meta(env).apply([{
  entity: { eid: crypto.randomUUID() },
  hostname: {
    name: shop,
    serves: row.entity.eid,
    stage: 'active',
    at: new Date().toISOString(),
  },
}], KERNEL)

// A browser on one host: it keeps the cookies it is given, and every address
// it asked is kept too.
let browser = (host: string) => {
  let jar = new Map<string, string>()
  let asked: string[] = []
  let ask = async (path: string, fields?: Record<string, string>) => {
    asked.push(`${host}${path}`)
    let r = await k.at(host, path, {
      redirect: 'manual',
      headers: {
        cookie: [...jar].map(([n, v]) => `${n}=${v}`).join('; '),
        ...(fields
          ? { 'content-type': 'application/x-www-form-urlencoded' }
          : {}),
      },
      ...(fields
        ? { method: 'POST', body: String(new URLSearchParams(fields)) }
        : {}),
    })
    let set = r.headers.getSetCookie()
    for (let c of set) {
      let [name, value] = c.split(';')[0].split(/=(.*)/)
      jar.set(name, value)
    }
    return {
      status: r.status,
      location: r.headers.get('location'),
      set,
      text: await r.text(),
    }
  }
  return { ask, asked }
}

let read = (text: string) => parseHTML(text).document
let me = async (b: ReturnType<typeof browser>, path: string) =>
  JSON.parse((await b.ask(path)).text) as {
    person: string | null
    signIn: string | null
  }
let buyer = () => `${unique('buyer')}@example.net`

test("a stranger signs in on the app's page at its own domain", async () => {
  let b = browser(shop), email = buyer()
  let before = await me(b, '/api/me')
  equal(before.person, null)
  equal(
    before.signIn?.split('?')[0],
    `https://${shop}/_yaks/signin`,
  )
  let page = await b.ask('/_yaks/signin')
  let doc = read(page.text)
  equal(page.status, 200)
  equal(doc.querySelector('h1')!.textContent, 'Bound Books')
  ok(doc.body.textContent!.includes('Sign in to see your books.'))
  ok(doc.body.textContent!.includes('on yaks.app'))
  ok(!page.text.includes('Operator'))
  ok(!page.text.includes('building credit'))

  let sent = await b.ask('/_yaks/signin', { address: email })
  equal(sent.status, 200)
  ok(read(sent.text).querySelector('input[name=code]'))
  let got = await letter(k, email, 'code')
  equal(got.name, 'Bound Books')
  let code = /\b\d{6}\b/.exec(got.subject)![0]

  let wrong = code == '000000' ? '111111' : '000000'
  let missed = await b.ask('/_yaks/signin', { address: email, code: wrong })
  equal(missed.status, 400)
  ok(read(missed.text).querySelector('input[name=code]'))

  let inn = await b.ask('/_yaks/signin', { address: email, code })
  equal([inn.status, inn.location], [303, `https://${shop}/`])
  let session = inn.set.find((c) => c.startsWith('yak_session='))!
  ok(session && !/domain=/i.test(session))
  let after = await me(b, '/api/me')
  ok(after.person)
  equal(after.signIn, null)
  ok(b.asked.every((at) => at.startsWith(shop)))
  // A buyer is no yaks.app customer: they hold no space.
  equal(await k.dir.seats(after.person!, 'owner'), [])
  // Signed in already, the page sends them on.
  equal((await b.ask('/_yaks/signin')).status, 303)
})

test("the letter's link signs in on the host that asked for it", async () => {
  let b = browser(shop), email = buyer()
  await b.ask('/_yaks/signin', { address: email, return: '/?order=7' })
  let body = (await letter(k, email, 'code')).body
  let link = new URL(/https:\/\/\S+\/_yaks\/signin\?t=\S+/.exec(body)![0])
  equal(link.hostname, shop)
  // Opening it spends nothing: the button does.
  let shown = await b.ask(link.pathname + link.search)
  let t = read(shown.text).querySelector('input[name=t]')!
    .getAttribute('value')!
  let inn = await b.ask('/_yaks/signin', { t })
  equal([inn.status, inn.location], [303, `https://${shop}/?order=7`])
  ok((await me(b, '/api/me')).person)
  let again = await browser(shop).ask('/_yaks/signin', { t })
  equal(again.status, 400)
})

test("the app's page on the space's address signs in for the apex", async () => {
  let host = `${owner.name}.${k.host}`
  let b = browser(host), email = buyer()
  let at = `/${app}/_yaks/signin`
  equal(
    (await me(b, `/${app}/api/me`)).signIn?.split('?')[0],
    `https://${host}${at}`,
  )
  // A return off this origin is not followed.
  let page = await b.ask(`${at}?return=https://elsewhere.example/`)
  equal(
    read(page.text).querySelector('input[name=return]')!.getAttribute('value'),
    `https://${host}/${app}/`,
  )
  await b.ask(at, { address: email })
  let code = /\b\d{6}\b/.exec((await letter(k, email, 'code')).subject)![0]
  let inn = await b.ask(at, {
    address: email,
    code,
    return: 'https://elsewhere.example/',
  })
  equal(inn.location, `https://${host}/${app}/`)
  let session = inn.set.find((c) => c.startsWith('yak_session='))!
  ok(session.toLowerCase().includes(`domain=${k.host}`))
  ok((await me(b, `/${app}/api/me`)).person)
})
