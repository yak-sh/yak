import { ledgerOf } from './visit.ts'
// A stranger signs in on an app's own page at the business's own domain
// (@yaks/identity/signin-page, D-523): the address, the code from the letter,
// then `me()` on that host, with nothing asked of yaks.app. The same page on
// the space's address, and the letter's link, spent on yaks.app.
// Google and a passkey happen at yaks.app's own address and hand the browser
// back to the app signed in, with no press to consent.
import { line } from '@yaks/query'
import { cleanup, equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { registration } from '@yaks/connections'
import { authenticator } from '@yaks/passkey/testing'
import { connector, fresh, signIn, unique } from './probe.ts'
import {
  letter,
  letters,
  mailed,
} from '../../packages/cloudflare-mail/testing.ts'
import { vaulted } from './testing.ts'
import { PROVIDERS } from '@yaks/identity/oidc'
import { verify } from '@yaks/identity/token'
import { mint } from '@yaks/identity/signin'
import { browserOf } from '@yaks/identity/browser-cookie'
import { COOKIE, HOST_COOKIE } from '@yaks/platform/cookie'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/store/meta'
import { seal } from '@yaks/platform/seal'
import { meta } from './speaks.ts'
import { arrivals } from '@yaks/visits/arrivals'
import { FUNNEL } from '@yaks/visits/view-point'
import { events } from '../../packages/operator/testing-events.ts'

// Google's token endpoint, stood in for: every code is `gina`'s.
let CLIENT = 'yaks-signin.apps.googleusercontent.com'
let gina = `${unique('gina')}@example.net`
let idToken = () =>
  `e30.${
    btoa(JSON.stringify({
      iss: 'https://accounts.google.com',
      aud: CLIENT,
      sub: gina,
      exp: Math.floor(Date.now() / 1000) + 3600,
      email: gina,
      email_verified: true,
    })).replaceAll('=', '')
  }.sig`

let env!: Env
let k = await fresh({
  ...vaulted(),
  SIGNIN_FETCH: () =>
    Promise.resolve(
      Response.json({ access_token: 'at', id_token: idToken() }),
    ),
}, (value) => env = value)
cleanup(() => k.stop())
await meta(env).apply([
  registration(PROVIDERS.google.client, { id: CLIENT, secret: 'shh' }),
], KERNEL)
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
let browser = (host: string, agent = '') => {
  let jar = new Map<string, string>()
  let asked: string[] = []
  let ask = async (path: string, fields?: Record<string, string>) => {
    asked.push(`${host}${path}`)
    let r = await k.at(host, path, {
      redirect: 'manual',
      headers: {
        cookie: [...jar].map(([n, v]) => `${n}=${v}`).join('; '),
        ...agent ? { 'user-agent': agent } : {},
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
  return { ask, asked, jar }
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
  ok(got.body.includes(`Enter this code only on ${shop}.`))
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
  let claims = await verify(
    session.split(';')[0].slice('yak_session='.length),
    k.secret,
  )
  equal(claims?.person, after.person)
  equal(claims?.space, (await k.dir.serves(shop))?.space.eid)
  ok(claims?.space)
  equal(after.signIn, null)
  ok(b.asked.every((at) => at.startsWith(shop)))
  // A buyer is no yaks.app customer: they hold no space.
  equal(await k.dir.seats(after.person!, 'owner'), [])
  // Signed in already, the page sends them on.
  equal((await b.ask('/_yaks/signin')).status, 303)
})

let SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'

test("an app's customer is a yaks.app sign-up only once they have a space", async () => {
  let email = buyer(), since = new Date().toISOString()
  let platform = (await k.dir.platform())!
  let signups = () =>
    k.views.points.filter((p) =>
      p.indexes?.[0] == FUNNEL && p.blobs?.[1] == 'signup'
    ).length
  let told = async () => {
    await k.deliveries()
    let { lines } = await events(k, platform.eid, k.owner.person)
    return lines.join('\n').split(`${email} joined yaks.app`).length - 1
  }
  let listed = async () =>
    (await arrivals(ledgerOf(env), since)).filter((p) => p.who == email)
      .map((p) => [p.door, p.slug])
  let before = signups()

  let b = browser(shop, SAFARI)
  await b.ask('/_yaks/signin', { address: email })
  let code = /\b\d{6}\b/.exec((await letter(k, email, 'code')).subject)![0]
  await b.ask('/_yaks/signin', { address: email, code })
  await k.settled()
  equal([signups() - before, await told(), await listed()], [0, 0, []])

  // Signing in at yaks.app itself mints their space.
  await signIn(k, email)
  await k.settled()
  equal(
    [signups() - before, await told(), await listed()],
    [1, 1, [['app', app]]],
  )
  await signIn(k, email)
  await k.settled()
  equal([signups() - before, await told()], [1, 1])
})

// The link in the letter `email` was last sent, which is always yaks.app's.
let linkTo = async (email: string) => {
  let body = (await letter(k, email, 'code')).body
  let link = new URL(/one click: (https:\/\/\S+)/.exec(body)![1])
  equal([link.host, link.pathname], [k.host, '/login/link'])
  return link
}

test("the letter's link signs in on yaks.app and comes back to the app's domain", async () => {
  let b = browser(shop), apex = browser(k.host), email = buyer()
  await b.ask('/_yaks/signin', { address: email, return: '/?order=7' })
  let link = await linkTo(email)
  // Opening it spends nothing: the button does.
  let shown = await apex.ask(link.pathname + link.search)
  ok(shown.text.includes(email))
  let t = read(shown.text).querySelector('input[name=t]')!
    .getAttribute('value')!
  let back = await apex.ask('/login/link', { t })
  equal([back.status, new URL(back.location!).host], [303, shop])
  let inn = await b.ask(path(back.location!))
  equal([inn.status, inn.location], [303, '/?order=7'])
  ok((await me(b, '/api/me')).person)
  equal((await browser(k.host).ask('/login/link', { t })).status, 400)
})

test("a letter's link opened on another device asks before the app's domain", async () => {
  let email = buyer(), apex = browser(k.host), other = browser(shop)
  await browser(shop).ask('/_yaks/signin', { address: email })
  let t = (await linkTo(email)).searchParams.get('t')!
  let back = await apex.ask('/login/link', { t })
  let inn = await other.ask(path(back.location!))
  equal(new URL(inn.location!).host, k.host)
  ok(!inn.set.some((c) => c.startsWith('yak_session=')))
  // Signed in on yaks.app, they are one press from the app.
  let asked = await apex.ask(path(inn.location!))
  equal(asked.status, 200)
  ok(asked.text.includes(shop))
})

test("a link sent to an app's address before is spent on yaks.app", async () => {
  let b = browser(shop), email = buyer()
  await b.ask('/_yaks/signin')
  let code = (await mint(meta(env), k.secret, email))!
  let once = { email, code, back: `https://${shop}/?order=7` }
  let t = await seal('link', { once }, k.secret)
  for (
    let sent of [
      await b.ask(`/_yaks/signin?t=${encodeURIComponent(t)}`),
      await b.ask('/_yaks/signin', { t }),
    ]
  ) {
    equal([sent.status, new URL(sent.location!).host], [303, k.host])
    ok(!sent.set.some((c) => c.startsWith('yak_session=')))
    once = { ...once, back: sent.location! }
  }
  let on = new URL(once.back).searchParams.get('t')!
  let back = await browser(k.host).ask('/login/link', { t: on })
  let inn = await b.ask(path(back.location!))
  equal([inn.status, inn.location], [303, '/?order=7'])
  ok((await me(b, '/api/me')).person)
})

test('a code entered at a space signs in only on that space', async () => {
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
  let session = inn.set.find((c) => c.startsWith(`${HOST_COOKIE}=`))!
  ok(session && !/domain=/i.test(session))
  let claims = await verify(b.jar.get(HOST_COOKIE)!, k.secret)
  equal(claims?.space, (await k.dir.space(owner.name))?.eid)
  ok((await me(b, `/${app}/api/me`)).person)
})

test('a browser enters its code on yaks.app and returns without sharing cookies', async () => {
  let host = `${owner.name}.${k.host}`
  let b = browser(host), apex = browser(k.host), email = buyer()
  let at = `/${app}/_yaks/signin`, back = `/${app}/?order=7`
  let page = read(
    (await b.ask(`${at}?return=${encodeURIComponent(back)}`)).text,
  )
  ok(page.querySelector('[data-apex-code] button[value=code]'))
  ok(page.querySelector('[data-local-code][hidden]'))
  let away = await b.ask(at, { with: 'code', return: back })
  let target = new URL(away.location!)
  equal(target.host, k.host)
  let branded = read((await apex.ask(path(target.href))).text)
  equal(
    branded.querySelector('h1')?.textContent,
    page.querySelector('h1')?.textContent,
  )
  ok(branded.querySelector('input[name=address]'))
  let context = branded.querySelector('input[name=app]')!.getAttribute('value')!
  let sent = await apex.ask('/login', { app: context, address: email })
  ok(read(sent.text).querySelector('input[name=code]'))
  let got = await letter(k, email, 'code')
  ok(got.body.includes(`Enter this code only on ${k.host}.`))
  let code = /\b\d{6}\b/.exec(got.subject)![0]
  let inn = await apex.ask('/login', { app: context, address: email, code })
  equal(inn.status, 303)
  let handoff = new URL(inn.location!)
  equal([handoff.host, handoff.pathname], [host, '/__yak/signin'])
  let wrongWindow = await browser(host).ask(path(handoff.href))
  equal(new URL(wrongWindow.location!).host, k.host)
  let resumed = await b.ask(path(handoff.href))
  equal([resumed.status, resumed.location], [303, back])
  let claims = await verify(b.jar.get(HOST_COOKIE)!, k.secret)
  equal(claims?.space, (await k.dir.space(owner.name))?.eid)
  equal((await me(b, `/${app}/api/me`)).person, claims?.person)
})

test('an already-sent code still opens the original app page', async () => {
  let host = `${owner.name}.${k.host}`, b = browser(host), email = buyer()
  let at = `/${app}/_yaks/signin`
  await b.ask(at)
  let cookie = `${COOKIE}=${b.jar.get(COOKIE)}`
  let req = new Request(`https://${host}${at}`, { headers: { cookie } })
  let via = (await browserOf(req, k.secret))!.via
  let code = (await mint(meta(env), k.secret, email, '', { browser: via }))!
  equal((await b.ask(at, { address: email, code })).status, 303)
  let claims = await verify(b.jar.get(HOST_COOKIE)!, k.secret)
  equal(claims?.space, (await k.dir.space(owner.name))?.eid)
})

// On the app's page, press `way` and follow it to yaks.app's address.
let sent = async (b: ReturnType<typeof browser>, at: string, way: string) => {
  let page = read((await b.ask(at)).text)
  ok(page.querySelector(`button[name=with][value=${way}]`))
  let root = at.replace('_yaks/signin', '')
  let away = await b.ask(at, { with: way, return: `${root}?order=7` })
  equal(away.status, 303)
  let to = new URL(away.location!)
  equal(to.host, k.host)
  return to.pathname + to.search
}

// Through Google and back to the callback, in the apex's browser.
let google = async (apex: ReturnType<typeof browser>, begin: string) => {
  let went = await apex.ask(begin)
  equal(went.status, 303)
  let to = new URL(went.location!)
  equal(to.origin + to.pathname, PROVIDERS.google.authorize)
  let state = to.searchParams.get('state')!
  return apex.ask(`/login/google/callback?code=C&state=${state}`)
}

let path = (href: string) => {
  let url = new URL(href)
  return url.pathname + url.search
}

test("Google from the app's page at its own domain signs in there", async () => {
  let b = browser(shop), apex = browser(k.host)
  let back = await google(apex, await sent(b, '/_yaks/signin', 'google'))
  equal(back.status, 303)
  equal(new URL(back.location!).host, shop)
  // No press to consent: the browser that began there is signed in.
  let inn = await b.ask(path(back.location!))
  equal([inn.status, inn.location], [303, '/?order=7'])
  let person = (await me(b, '/api/me')).person!
  ok(person)
  equal(await k.dir.seats(person, 'owner'), [])
})

test('a handoff opened in another browser asks before signing it in', async () => {
  let apex = browser(k.host)
  let begin = await sent(browser(shop), '/_yaks/signin', 'google')
  let back = await google(apex, begin)
  let other = browser(shop)
  let inn = await other.ask(path(back.location!))
  equal(new URL(inn.location!).host, k.host)
  ok(!inn.set.some((c) => c.startsWith('yak_session=')))
})

test("Google from the app's page on the space's address signs in there", async () => {
  let host = `${owner.name}.${k.host}`
  let b = browser(host), apex = browser(k.host)
  let back = await google(
    apex,
    await sent(b, `/${app}/_yaks/signin`, 'google'),
  )
  equal([back.status, back.location], [303, `https://${host}/${app}/?order=7`])
  ok(back.set.some((c) => c.startsWith('yak_session=')))
})

test("a space's own page signs its owner in to its Dashboard there", async () => {
  let host = `${owner.name}.${k.host}`, at = '/_yaks/signin'
  let tiles = async (b: ReturnType<typeof browser>) =>
    [...read((await b.ask('/')).text).querySelectorAll('.Dash_App')]
      .map((a) => a.getAttribute('href'))
  let b = browser(host)
  equal(await tiles(b), [])
  // A return off this origin is not followed.
  let page = await b.ask(`${at}?return=https://elsewhere.example/`)
  equal(
    read(page.text).querySelector('input[name=return]')!.getAttribute('value'),
    `https://${host}/`,
  )
  let received = letters(k, owner.email).length
  await b.ask(at, { address: owner.email })
  let code = await mailed(k, owner.email, received)
  let inn = await b.ask(at, {
    address: owner.email,
    code,
    return: 'https://elsewhere.example/',
  })
  equal([inn.status, inn.location], [303, `https://${host}/`])
  equal(await tiles(b), [`/${app}/`])
  ok(b.asked.every((to) => to.startsWith(host)))
})

test("the letter's link and Google from a space's own page come back to it", async () => {
  let host = `${owner.name}.${k.host}`, at = '/_yaks/signin'
  let b = browser(host), email = buyer()
  await b.ask(at, { address: email })
  let t = (await linkTo(email)).searchParams.get('t')!
  let inn = await browser(k.host).ask('/login/link', { t })
  equal([inn.status, inn.location], [303, `https://${host}/`])
  ok(inn.set.some((c) => c.startsWith('yak_session=')))
  equal((await browser(k.host).ask('/login/link', { t })).status, 400)

  let back = await google(
    browser(k.host),
    await sent(browser(host), at, 'google'),
  )
  equal([back.status, back.location], [303, `https://${host}/?order=7`])
  ok(back.set.some((c) => c.startsWith('yak_session=')))
})

test("a passkey from the app's page is answered on yaks.app", async () => {
  // Somebody with a passkey made on yaks.app.
  let held = await signIn(k)
  let device = await authenticator(`https://${k.host}`, held.person)
  let mine = browser(k.host)
  let jar: string[] = []
  let [name, value] = held.cookie.split(/=(.*)/)
  let kept = async (at: string, fields: Record<string, string> = {}) => {
    let r = await k.at(k.host, at, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        cookie: [`${name}=${value}`, ...jar].join('; '),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: String(new URLSearchParams(fields)),
    })
    jar = r.headers.getSetCookie().map((c) => c.split(';')[0])
    return r
  }
  let made = await device.create(
    await (await kept('/login/passkey/add/options')).json(),
  )
  await (await kept('/login/passkey/add', { passkey: JSON.stringify(made) }))
    .body?.cancel()

  let host = `${owner.name}.${k.host}`
  let at = `/${app}/_yaks/signin`
  let shown = await mine.ask(await sent(browser(host), at, 'passkey'))
  let form = read(shown.text).querySelector('form[data-passkey=sign-in]')!
  let errand = form.querySelector('input[name=app]')!.getAttribute('value')!
  ok(read(shown.text).body.textContent!.includes(host))
  let use = async (d: typeof device) => {
    let asked = await mine.ask('/login/passkey/options', {})
    let used = await d.get(JSON.parse(asked.text))
    return mine.ask('/login/passkey', {
      app: errand,
      passkey: JSON.stringify(used),
    })
  }
  // Any page on a space's address may run a ceremony for yaks.app, so only
  // one answered on yaks.app's own origin signs anybody in.
  let elsewhere = await use({
    ...device,
    get: (o) => device.get(o, { origin: `https://${host}` }),
  })
  equal(elsewhere.status, 400)
  let inn = await use(device)
  equal(
    [inn.status, inn.location],
    [303, `https://${host}/${app}/?order=7`],
  )
})

test("a home app's letter links to yaks.app, and comes back to the front page", async () => {
  // A home app is mounted at `/`, so its code can read every address there.
  await agent.tool('app_set', { app, home: true, access: 'public' })
  let host = `${owner.name}.${k.host}`, at = '/_yaks/signin'
  let page = await browser(host).ask(at)
  equal(read(page.text).querySelector('h1')!.textContent, 'Bound Books')
  let email = buyer()
  await browser(host).ask(at, { address: email, return: '/?order=7' })
  let t = (await linkTo(email)).searchParams.get('t')!
  let inn = await browser(k.host).ask('/login/link', { t })
  equal([inn.status, inn.location], [303, `https://${host}/?order=7`])
  ok(inn.set.some((c) => c.startsWith('yak_session=')))
})
