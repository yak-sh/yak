import { ledgerOf } from './visit.ts'
// Where each person came from when they signed up (T-154825), through the
// whole kernel: a home page with a campaign's link, an app's badge, an
// assistant's connector, an invitation (credited to whoever sent it), a
// letter and the home page's box, and a person's invite link (T-3445)
// followed to the sign-in page and to the box, then one read listing them
// since a time.
import { type Row } from '@yaks/platform/directory-row'
import { events } from '../../packages/operator/testing-events.ts'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { cameSays, type Funnel } from '@yaks/visits/funnel'
import { accepted, authorizing, connector, fresh, signIn } from './probe.ts'
import { letter, mailed } from '../../packages/cloudflare-mail/testing.ts'
import type { Env } from './env.ts'
import { arrivals, forgotten } from '@yaks/visits/arrivals'
import { KERNEL } from '@yaks/store/meta'
import { line } from '@yaks/query'
import { COOKIE as CAME } from '@yaks/visits/platform-arrival'
import { REFERRAL } from '@yaks/member/referral-link'
import { COOKIE } from '@yaks/platform/cookie'
import { START } from '@yaks/platform/routes'
import { meta } from './speaks.ts'
import { monthOn } from '@yaks/billing/referral-reward'
import { friendsOf } from '@yaks/friends/friend-reads'
import { INVITE_PAGE, inviteOf } from '@yaks/dashboard/account-rows'
import { shareCodeOf, shareLink } from '@yaks/member/referral'
import { personRows } from './side.ts'
import { analytics } from '../../packages/cloudflare/testing.ts'

let env!: Env
let k = await fresh({}, (e) => {
  env = e
})

let BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'
let cookieIn = (r: Response, name: string) =>
  r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(
    ';',
  )[0] ??
    ''
let post = (
  path: string,
  fields: Record<string, string>,
  cookie = '',
  host = k.host,
) =>
  k.at(host, path, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': BROWSER,
      ...cookie ? { cookie } : {},
    },
    body: new URLSearchParams(fields).toString(),
  })
// The arrival a page opened from `path` keeps on the browser.
let opened = async (path: string) => {
  let r = await k.at(k.host, path, { headers: { 'user-agent': BROWSER } })
  await r.body?.cancel()
  return cookieIn(r, CAME)
}
// Signing up at /login by the code a letter carries, on a browser holding
// `came`, with an assistant's authorize request riding along where `q` is.
let signUp = async (address: string, came = '', q = '') => {
  let with_: Record<string, string> = q ? { q } : {}
  let asked = await post('/login', { address, ...with_ }, came)
  await asked.body?.cancel()
  let browser = [came, cookieIn(asked, COOKIE)].filter(Boolean).join('; ')
  let code = await mailed(k, address)
  let inn = await post('/login/code', { address, code, ...with_ }, browser)
  let session = cookieIn(inn, COOKIE)
  await inn.body?.cancel()
  return session
}

let owner = await signIn(k, 'owner@example.com')
let agent = connector(k, owner.cookie)
let app = (await agent.answer('app_new', { slug: 'recipes', title: 'Recipes' }))
  .value!.eid as string
let since = new Date().toISOString()

await signUp(
  'ana@example.com',
  await opened('/churches?utm_source=meta&utm_campaign=pilot'),
)
await signUp('bo@example.com', await opened(`/?app=${app}`))
await signUp(
  'cy@example.com',
  '',
  (await authorizing(k, { name: 'Claude' })).q,
)
await agent.tool('member_add', { email: 'di@example.com' })
let invited = await letter(k, 'di@example.com', '/invite?t=')
let t = new URL(/https:\/\/\S+\/invite\?t=\S+/.exec(invited.body)![0])
  .searchParams.get('t')!
let pressed = await post('/invite', { t })
await pressed.body?.cancel()
// Di, signed up by the invitation, builds her first app in her own space.
await connector(k, cookieIn(pressed, COOKIE)).answer('app_new', {
  slug: 'garden',
  title: 'Garden',
})
let { joined } = await import('./identity.ts')
await joined(env, 'eve@example.com', 'Eve', 'Hello')
let church = await opened('/churches')
let built = await post(START, { say: 'A sign-up sheet' }, church)
await built.body?.cancel()
await signUp('fay@example.com', [church, cookieIn(built, COOKIE)].join('; '))

// The owner's invite link, from their invite graph row. Gil follows it to the
// sign-in page, and Hal to the box, which builds his first app before he
// signs up.
let page = (path: string, cookie = '') =>
  k.at(k.host, path, {
    headers: { 'user-agent': BROWSER, ...cookie ? { cookie } : {} },
  })
let mine = inviteOf(await personRows(k.dir, owner.person, INVITE_PAGE, env))!
let link = new URL(mine.link)
let sharing = new URL(mine.share!)
let landing = await page(link.pathname)
let kept = cookieIn(landing, CAME)
let card = parseHTML(await landing.text()).document
await signUp('gil@example.com', kept)
let boxed = await post(START, { say: 'A chore chart' }, kept)
await boxed.body?.cancel()
let hal = [kept, cookieIn(boxed, COOKIE)].join('; ')
await connector(k, cookieIn(boxed, COOKIE)).answer('app_new', {
  slug: 'chores',
  title: 'Chores',
})
await signUp('hal@example.com', hal)
await k.deliveries()
let referrals = await meta(env).query(
  '.referral !badge_referral ?rewarded',
) as Row[]

test('one read lists each new person since a time and where they came from', async () => {
  let read = (await arrivals(ledgerOf(env), since)).map(
    ({ who, door, page, campaign, slug, assistant, invited }) => ({
      who,
      door,
      ...page ? { page } : {},
      ...campaign ? { campaign } : {},
      ...slug ? { slug } : {},
      ...assistant ? { assistant } : {},
      ...invited ? { invited } : {},
    }),
  )
  equal(read, [
    {
      who: 'ana@example.com',
      door: 'login',
      page: 'church',
      campaign: 'meta//pilot',
    },
    {
      who: 'bo@example.com',
      door: 'login',
      page: 'ask',
      slug: 'recipes',
      invited: 'owner@example.com',
    },
    { who: 'cy@example.com', door: 'connector', assistant: 'Claude' },
    { who: 'di@example.com', door: 'invitation', invited: 'owner@example.com' },
    { who: 'eve@example.com', door: 'email' },
    { who: 'fay@example.com', door: 'box', page: 'church' },
    { who: 'gil@example.com', door: 'login', invited: 'owner@example.com' },
    { who: 'hal@example.com', door: 'box', invited: 'owner@example.com' },
  ])
})

test('each was marked a sign-up, once they had a space', async () => {
  await k.settled()
  let marked = new Set(
    (await meta(env).query('.person .signed_up') as Row[]).map((r) =>
      r.entity.eid
    ),
  )
  let listed = await arrivals(ledgerOf(env), since)
  equal(listed.filter((p) => !marked.has(p.person)), [])
})

test("a person's invite link says who invited them and what they get, over the sign-in form", () => {
  equal(link.pathname.length, '/i/'.length + 5)
  equal(card.querySelector('h1')?.textContent, 'owner invited you to yaks.app')
  ok(
    card.querySelector('h1 + p')?.textContent?.includes('a space of your own'),
  )
  ok(card.querySelector('form[action="/login"] [name=address]'))
})

test('a sign-up by an invitation, or on a browser that opened an invite link by whichever door, is credited, and a first app gives the month', () => {
  equal(referrals.length, 3)
  equal(referrals.filter((r) => r.rewarded).length, 2)
})

test('a sign-up before the time is not listed', async () => {
  equal((await arrivals(ledgerOf(env), new Date().toISOString())).length, 0)
  equal(
    (await arrivals(ledgerOf(env), '2000-01-01T00:00:00.000Z')).some((p) =>
      p.who == 'owner@example.com'
    ),
    true,
  )
})

test('a published app badge credits its own space when the referred account builds its first app', async () => {
  let space = 'badge-kitchen', slug = 'family-recipes'
  await agent.tool('space_new', { slug: space, title: 'Kitchen' })
  let app = (await agent.answer('app_new', { space, slug, title: 'Recipes' }))
    .value!.eid as string
  await agent.tool('app_files', {
    space,
    app: slug,
    op: 'write',
    path: 'index.html',
    content:
      `<h1>Recipes</h1><a id="platform" href="https://${k.host}/pricing?utm_source=recipe#plans">Pricing</a>`,
  })
  await agent.tool('app_deploy', { space, app: slug })
  await agent.tool('app_publish', { space, app: slug })
  let source = (await k.dir.space(space))!
  let own = await k.dir.own(owner.person)
  let ownUntil = own.comped
  let html = await (await k.at(`${space}.${k.host}`, `/${slug}/`)).text()
  let appPage = parseHTML(html).document
  let badge = appPage.querySelector('[data-yak-badge]')
  let href = new URL(badge!.getAttribute('data-yak-badge')!)
  equal(href.pathname, `/apps/${slug}`)
  let came = await opened(href.pathname + href.search)

  let address = 'badge-newcomer@example.com'
  let cookie = await signUp(address, came)
  ok(cookie)
  await k.settled()
  let person = (await k.dir.personAt(address))!
  let pending = await k.dir.referral(person)
  equal(pending?.inviter, owner.person)
  equal(pending?.badge, { app, space: source.eid })
  equal(pending?.rewarded, null)
  equal((await k.dir.at(source.eid))?.comped, null)

  let builder = connector(k, cookie)
  await builder.tool('app_install', { name: slug })
  await k.settled()
  equal((await k.dir.referral(person))?.rewarded, null)
  await builder.tool('app_new', { slug: 'first', title: 'First' })
  await k.settled()
  let given = (await k.dir.referral(person))!.rewarded!
  equal(given.space, source.eid)
  equal(given.until, monthOn(given.at))
  equal((await k.dir.at(source.eid))?.comped, given.until)
  equal((await k.dir.at(own.eid))?.comped, ownUntil)
  await builder.tool('app_new', { slug: 'next', title: 'Next' })
  await k.settled()
  equal((await k.dir.referral(person))?.rewarded, given)
  equal((await k.dir.at(source.eid))?.comped, given.until)

  let { lines, updates } = await events(k, source.eid, owner.person)
  equal([lines.length, updates.length], [1, 0])
  ok(lines[0].startsWith('Your app earned a free month'))
  ok(lines[0].includes('the family-recipes badge'))

  let platform = new URL(
    appPage.querySelector('#platform')!.getAttribute('href')!,
  )
  equal(platform.searchParams.get('from_app'), app)
  equal(platform.searchParams.get('utm_source'), 'recipe')
  equal(platform.hash, '#plans')
  let appArrival = 'app-link-newcomer@example.com'
  await signUp(appArrival, await browse(platform.pathname + platform.search))
  let fromApp = await referralOf(appArrival)
  equal(fromApp?.inviter, owner.person)
  equal(fromApp?.badge, null)

  let index =
    parseHTML(await (await k.at(`${space}.${k.host}`, '/')).text()).document
  // The space's own sign-in page credits the space for whoever signs up there.
  let signInLink = new URL(
    index.querySelector('a[href*="/_yaks/signin?"]')!.getAttribute('href')!,
  )
  equal(signInLink.hostname, `${space}.${k.host}`)
  let spaceArrival = 'space-link-newcomer@example.com'
  let asked = await post(
    signInLink.pathname,
    { address: spaceArrival },
    '',
    signInLink.hostname,
  )
  await asked.body?.cancel()
  let inn = await post(
    signInLink.pathname,
    { address: spaceArrival, code: await mailed(k, spaceArrival) },
    cookieIn(asked, COOKIE),
    signInLink.hostname,
  )
  await inn.body?.cancel()
  equal(inn.status, 303)
  await k.settled()
  equal((await referralOf(spaceArrival))?.inviter, owner.person)

  let sql = analytics(() => [])
  try {
    env.CF_ANALYTICS_TOKEN = 'test'
    env.CF_ACCOUNT = 'test'
    let response = await page('/api/funnel', k.owner.cookie)
    if (!response.ok) {
      throw new Error(
        `Funnel ${response.status}: ${await response.text()}; ${
          JSON.stringify(k.reported.at(-1))
        }`,
      )
    }
    let funnel = await response.json() as Funnel
    equal(funnel.badgeReferrals?.find((r) => r.app == app), {
      app,
      label: `${space}/${slug}`,
      signups: 1,
      rewarded: 1,
    })
    let dashboard = await (await page('/admin/funnel', k.owner.cookie)).text()
    ok(dashboard.includes('1 sign-up · 1 free month earned'))
  } finally {
    sql.done()
  }
})

// A browser following `paths` in turn, holding the arrival and referral
// cookies each page kept.
let browse = async (...paths: string[]) => {
  let jar = new Map<string, string>()
  for (let path of paths) {
    let r = await page(path, [...jar.values()].join('; '))
    await r.body?.cancel()
    for (let name of [CAME, REFERRAL]) {
      let kept = cookieIn(r, name)
      if (kept) jar.set(name, kept)
    }
  }
  return [...jar.values()].join('; ')
}
let referralOf = async (address: string) =>
  await k.dir.referral((await k.dir.personAt(address))!)

test('a sign-up later, after browsing other links, credits the referral link followed last', async () => {
  let badge = `/?app=${app}`, invite = link.pathname
  await signUp('ivy@example.com', await browse(invite, '/?utm_source=meta'))
  await signUp('jo@example.com', await browse(badge, invite, '/churches'))
  await signUp('kay@example.com', await browse(invite, badge, '/pricing'))
  await k.settled()
  equal((await referralOf('ivy@example.com'))?.inviter, owner.person)
  equal((await referralOf('jo@example.com'))?.inviter, owner.person)
  equal((await referralOf('kay@example.com'))?.badge?.app, app)
})

test('an invitation opened on a browser credits whoever sent it when somebody signs up there later, by any address', async () => {
  await agent.tool('member_add', { email: 'lu-work@example.com' })
  let sent = await letter(k, 'lu-work@example.com', '/invite?t=')
  let opened = new URL(/https:\/\/\S+\/invite\?t=\S+/.exec(sent.body)![0])
  let cookie = await browse(opened.pathname + opened.search, '/pricing')
  ok(cookie.includes(`${REFERRAL}=invitation=`))
  await signUp('lu@example.com', cookie)
  await k.settled()
  equal((await referralOf('lu@example.com'))?.inviter, owner.person)
})

test('an invited person who signed up by code elsewhere credits whoever invited them on accepting, and their first app gives the month', async () => {
  await agent.tool('member_add', { email: 'mo@example.com' })
  let session = await signUp('mo@example.com')
  equal(await referralOf('mo@example.com'), null)
  await accepted(k, 'mo@example.com', session)
  equal((await referralOf('mo@example.com'))?.inviter, owner.person)
  await connector(k, session).answer('app_new', { slug: 'mo', title: 'Mo' })
  await k.settled()
  ok((await referralOf('mo@example.com'))?.rewarded)
})

test('a member’s public address credits their sign-up and first-app month without asking to be friends', async () => {
  let sharer = await signIn(k, 'member-sharer@example.com')
  let address = 'shared-newcomer@example.com'
  let cookies = await browse(
    link.pathname,
    new URL(shareLink(sharing.href, await shareCodeOf(k.dir, sharer.person)))
      .search,
    '/pricing?utm_source=news',
  )
  let session = await signUp(address, cookies)
  await k.settled()

  let person = (await k.dir.personAt(address))!
  equal((await k.dir.referral(person))?.inviter, sharer.person)
  equal((await k.dir.referral(person))?.rewarded, null)
  equal(
    (await friendsOf(k.dir, person)).some((f) => f.person == sharer.person),
    false,
  )
  let record = (await arrivals(ledgerOf(env), since)).find((p) =>
    p.person == person
  )!
  equal(record.invited, sharer.email)
  ok(cameSays(record).includes(`brought by ${sharer.email}`))

  await connector(k, session).answer('app_new', {
    slug: 'first',
    title: 'First',
  })
  await k.settled()
  let reward = (await k.dir.referral(person))?.rewarded
  equal(reward?.space, (await k.dir.own(sharer.person)).eid)
  equal(reward?.until, monthOn(reward!.at))
})

test('a public code in a formal invite URL does not invite a person', async () => {
  let address = 'mistaken-invite@example.com'
  await signUp(address, await browse(`/i/${sharing.searchParams.get('ref')}`))
  equal(await referralOf(address), null)
})

test('an ad visit that no sign-up follows keeps its user agent for a day', async () => {
  let at = new Date('2030-01-10T00:00:00.000Z')
  let came = async (hours: number) => {
    let eid = crypto.randomUUID()
    let then = new Date(at.getTime() - hours * 3_600_000).toISOString()
    await meta(env).apply([{
      entity: { eid },
      person: {},
      arrived: {
        at: then,
        door: 'box',
        said: { fbclid: 'Ab1' },
        agent: BROWSER,
        clicked: then,
      },
    }], KERNEL)
    return eid
  }
  let old = await came(30), fresh = await came(1)
  await forgotten(ledgerOf(env), at)
  let kept = async (eid: string) => {
    let [row] = await meta(env).query(
      line`.entity.eid=${eid}&.arrived`,
    ) as Row[]
    return [row.arrived?.agent ?? null, row.arrived?.said]
  }
  equal(await kept(old), [null, { fbclid: 'Ab1' }])
  equal(await kept(fresh), [BROWSER, { fbclid: 'Ab1' }])
})
