// Signing in with a number (T-136826), through the whole kernel: once the
// platform texts strangers (TEXT_SIGNUP), the sign-in card takes a US mobile
// number beside an email address, the code goes by text from the platform's
// number, and spending it lands a new person, wearing the number, on their
// own space. Before that, the card is the
// email card it always was.
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { cleanup, test, until } from '@yaks/testing'
import { KERNEL } from '@yaks/store/meta'
import { fresh, unique } from './probe.ts'
import { meta } from './speaks.ts'
import { endpoints } from './endpoints.ts'
import { CODE_NOTE, codeText, VISITS } from '@yaks/identity/signin'
import { NOT_EMAIL } from '@yaks/identity/signin-door'
import type { Env } from './env.ts'
import { channels } from './channels-host.ts'
import { arrived } from './operator-texts.ts'
import { REPLIES, texts as agreeing } from '@yaks/operator/operator-text-words'
import { onceLink, type Pass } from '@yaks/identity/link'
import { cookieValue } from '@yaks/platform/cookie'
import { opened } from '@yaks/platform/seal'
import { verify } from '@yaks/identity/token'
import { shareLink } from '@yaks/member/referral-link'

let FREE = '+18885550100'
let OLD = '+18885550101'
let texts: {
  from: string
  to: string | string[]
  text: string
  path: string
}[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let sent = await req.json()
  texts.push({
    from: sent.from,
    to: sent.to,
    text: sent.text,
    path: new URL(req.url).pathname,
  })
  return Response.json({ data: { id: `msg-${texts.length}` } })
})
cleanup(() => telnyx.stop())

let env!: Env
let k = await fresh({
  TELNYX_API: telnyx.url,
  TELNYX_API_KEY: 'a-key',
  PHONE_SENDER: { via: 'telnyx', number: FREE, retiring: [OLD] },
}, (e) => {
  env = e
})
cleanup(() => k.stop())

let browser = ''
let form = async (path: string, fields: Record<string, string>, ip = '') => {
  let res = await k.at('yaks.app', path, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...browser ? { cookie: browser } : {},
      ...(ip ? { 'cf-connecting-ip': ip } : {}),
    },
    body: new URLSearchParams(fields).toString(),
  })

  let kept = res.headers.getSetCookie().find((c) =>
    c.startsWith('yak_session=')
  )
  if (kept) browser = kept.split(';')[0]
  return res
}

let page = async (r: Response) => parseHTML(await r.text()).document

// Off: the email card, and a number is no address.
let offCard = await page(await k.at('yaks.app', '/login'))
let offNumber = await form('/login', { address: '269-555-0142' })
let offSaid = (await page(offNumber)).body.textContent ?? ''

// On.
env.TEXT_SIGNUP = 'on'
let card = await page(await k.at('yaks.app', '/login'))
let NUMBER = '+12695550142'
let asked = await form('/login', { address: '(269) 555-0142' }, '203.0.113.9')
let codeCard = await page(asked)
let [sent] = await until(() => texts.length ? texts.splice(0) : null)
let code = /\b(\d{6})\b/.exec(sent.text)![1]
let inn = await form('/login/code', { address: NUMBER, code })
let person = (await k.dir.phoned(NUMBER))!
let agreed = await k.dir.texting(person)
let known = await k.dir.known(person)
let spaces = await k.dir.seats(person, 'owner')

// The Operator texts them a link to its page (T-136825), and a link to
// somewhere else. A copy of its pass bound to another number is followed
// first, then the link twice.
let mine = spaces[0].space
let PAGE = `https://yaks.app/${mine.slug}`
let SHARE = shareLink('https://yaks.app/', 'k7q2m')
await channels(env, { read: () => [] }).text(
  {
    space: mine.eid,
    person,
    channel: 'text',
    address: NUMBER,
    reply_to: FREE,
  },
  {
    text:
      `Your page: ${PAGE}. External: https://example.com/x. Share: ${SHARE}`,
  },
  '',
)
let [told] = texts.splice(0)
let link =
  /https:\/\/yaks\.app\/login\/link\?t=[\w-]+\.[\w-]+/.exec(told.text)![0]
// The link's own button (identity.ts LINK): the press is what spends it.
let go = (href: string) =>
  k.at('yaks.app', '/login/link', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ t: new URL(href).searchParams.get('t')! }),
  })
let pass = (await opened<Pass>(
  'link',
  new URL(link).searchParams.get('t')!,
  env.SESSION_SECRET!,
))!
let elsewhere = await go(
  await onceLink(env.SESSION_SECRET!, { ...pass.once!, email: '+12695550199' }),
)
let followed = await go(link)
let session = await verify(
  cookieValue(followed.headers.get('set-cookie'))!,
  env.SESSION_SECRET!,
)
let twice = await go(link)

// The same words answered in a group text, which everyone in it reads.
await channels(env, { read: () => [] }).group(
  {
    space: mine.eid,
    person,
    channel: 'group',
    address: NUMBER,
    reply_to: FREE,
    group: ['+12695550199'],
  },
  { text: `Your page: ${PAGE}` },
  '',
)
let [grouped] = texts.splice(0)

// Somebody who signed up by email and gave their number on the Operator
// page, then signs in with the number.
let ada = await k.account('ada@example.com')
let ADA = '+12695550123'
await k.dir.apply(
  { entities: agreeing(ada.person, ADA, true) },
  { 'x-yak-person': ada.person },
)
browser = ''
await (await form('/login', { address: ADA }, '203.0.113.10')).body?.cancel()
let [adaSent] = await until(() => texts.length ? texts.splice(0) : null)
let adaIn = await form('/login/code', {
  address: ADA,
  code: /\b(\d{6})\b/.exec(adaSent.text)![1],
})
let adaSession = await verify(
  cookieValue(adaIn.headers.get('set-cookie'))!,
  env.SESSION_SECRET!,
)

// Texts to the number the platform is retiring, from a stranger: STOP, then
// what a sign-up text says.
let STRANGER = '+12695550177'
let toOld = (text: string, id: string) =>
  arrived(env, {
    via: 'telnyx',
    id,
    from: STRANGER,
    to: OLD,
    text,
    at: new Date().toISOString(),
    rcs: false,
    media: [],
  })
await toOld('STOP', 'in-1')
let [stopped] = await until(() => texts.length ? texts.splice(0) : null)
await toOld('Hi yaks.app, sign me up!', 'in-2')
let stranger = await k.dir.phoned(STRANGER)
texts.splice(0)

// A number signing in to an app on its own domain, which mints no space
// (T-9173). The Operator's welcome follows agreeing to its texts
// (phone-contact.ts), never a sign-in.
let SHOPPER = '+12695550171'
let slug = unique('press'), shop = crypto.randomUUID()
let place = crypto.randomUUID(), own = `${slug}.example.com`
await meta(env).apply([
  { entity: { eid: place }, space: { slug, store: slug } },
  {
    entity: { eid: shop },
    app: { space: place, slug: 'books', access: 'public' },
    doc: { title: 'Bound Books' },
  },
  {
    entity: { eid: crypto.randomUUID() },
    hostname: {
      name: own,
      serves: shop,
      stage: 'active',
      at: new Date().toISOString(),
    },
  },
], KERNEL)
let back = `https://${own}/checkout`
browser = ''
await (await form(
  '/login',
  { address: SHOPPER, return: back },
  '203.0.113.11',
)).body?.cancel()
let shopSent = await until(() => texts.find((t) => t.to == SHOPPER))
let shopCode = /\b(\d{6})\b/.exec(shopSent.text)![1]
await (await form('/login/code', {
  address: SHOPPER,
  code: shopCode,
  return: back,
})).body?.cancel()
await k.settled()
let shopTexts = texts.splice(0).filter((t) => t.to == SHOPPER)
let shopper = await k.dir.phoned(SHOPPER)
let shopperSpaces = await k.dir.seats(shopper!, 'owner')

test('until the platform texts strangers, the card asks for an email and a number is refused', () => {
  assert(offCard.querySelector('input[name="address"][type="email"]'))
  assertEquals(offCard.querySelector('#by-text'), null)
  assertEquals(offNumber.status, 400)
  assert(offSaid.includes(NOT_EMAIL))
})

test('then one box takes an email or a mobile number, with what a number agrees to beside it', () => {
  let box = card.querySelector('input[name="address"]')!
  assertEquals(box.getAttribute('type'), 'text')
  assertEquals(box.getAttribute('aria-describedby'), 'by-text')
  assert(card.querySelector('#by-text')!.textContent!.includes(CODE_NOTE))
})

test('the platform texts the code and the code form names the mobile number', () => {
  assertEquals(asked.status, 200)
  assertEquals([sent.from, sent.to], [FREE, NUMBER])
  assertEquals(sent.text, codeText(code, undefined, k.host))
  assert(codeCard.body.textContent!.includes('(269) 555-0142'))
  assertEquals(
    codeCard.querySelector('form[action="/login/code"] input[name="address"]')
      ?.getAttribute('value'),
    NUMBER,
  )
})

test('the code lands a new person wearing the number, on their own space, not yet subscribed to Operator texts', () => {
  assertEquals(inn.status, 303)
  assert(inn.headers.get('set-cookie'))
  assertEquals(known, null, 'no address')
  assertEquals(agreed, null, 'the code card agreed to codes alone')
  assertEquals(spaces.length, 1)
})

test("a number signing in for an app's return is sent the code and nothing else", () => {
  assert(shopper, 'the code signed them in')
  assertEquals(shopTexts.map((t) => t.text), [
    codeText(shopCode, 'Bound Books', k.host),
  ])
  assertEquals(shopperSpaces, [])
})

test('one visitor gets five texted codes an hour, whichever numbers they type', async () => {
  let ip = '198.51.100.7'
  let statuses = []
  for (let i = 0; i <= VISITS; i++) {
    let r = await form('/login', { address: `269555${1000 + i}` }, ip)
    await r.body?.cancel()
    statuses.push(r.status)
  }
  assertEquals(statuses, [...Array(VISITS).fill(200), 429])
  await until(() => texts.length >= VISITS)
  assertEquals(texts.splice(0).length, VISITS)
})

test("a link in the Operator's text signs its person in, once, onto the page it named", () => {
  assert(
    told.text.startsWith(`Your page: ${link}. External: https://example.com/x`),
  )
  assertEquals(pass.once!.email, NUMBER)
  assertEquals(pass.once!.back, PAGE)
  assertEquals(elsewhere.status, 400, 'bound to the number')
  assertEquals(followed.status, 303)
  assertEquals(followed.headers.get('location'), PAGE)
  assertEquals(session?.person, person)
  assertEquals(twice.status, 400, 'single use')
})

test('an Operator text keeps its public referral link ready to forward', () => {
  assert(told.text.includes(`Share: ${SHARE}`))
})

test('a group text is answered to everyone in it, its links signing nobody in', () => {
  assertEquals(grouped.path, '/messages/group_mms')
  assertEquals(grouped.to, [NUMBER, '+12695550199'])
  assert(grouped.text.startsWith(`Your page: ${PAGE}\n\n`))
})

test('a number an email account gave signs in to that same account', () => {
  assertEquals(adaIn.status, 303)
  assertEquals(adaSession?.person, ada.person)
})

test('a number the platform is retiring still answers STOP from itself, and signs nobody up', () => {
  assertEquals([stopped.from, stopped.to, stopped.text], [
    OLD,
    STRANGER,
    REPLIES.stop,
  ])
  assertEquals(stranger, null)
})
