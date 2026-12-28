// The home page's conversation, through the whole kernel: a stranger's words
// sent by the page's script are answered with where their conversation is,
// and the frame it names opens that conversation on their browser's sign-in.
import { equal, ok, test, until } from '@yaks/testing'
import { COOKIE } from '@yaks/platform/cookie'
import { homePanel, START } from '@yaks/platform/routes'
import { PANEL } from '@yaks/operator/operator-panel'
import { fresh } from './probe.ts'
import { mailed } from '../../packages/cloudflare-mail/testing.ts'

let k = await fresh({})
let BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'
let said = await k.at(k.host, START, {
  method: 'POST',
  redirect: 'manual',
  headers: {
    'content-type': 'application/x-www-form-urlencoded',
    'user-agent': BROWSER,
    accept: 'application/json',
  },
  body: new URLSearchParams({ say: 'A sign-up sheet' }).toString(),
})
let sessionOf = (r: Response) =>
  r.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE}=`))?.split(
    ';',
  )[0] ?? ''
let cookie = sessionOf(said)
let answer = await said.json() as {
  chat: string
  panel: string
  newcomer: boolean
}
let frame = (path: string, with_ = cookie) =>
  k.at(k.host, path, {
    redirect: 'manual',
    headers: {
      ...with_ ? { cookie: with_ } : {},
      'user-agent': BROWSER,
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'iframe',
    },
  })

test("a stranger's words sent by the page are answered with their conversation", () => {
  equal(said.status, 200)
  ok(cookie)
  equal(answer.newcomer, true)
  let slug = new URL(answer.panel).searchParams.get('home')!
  equal(
    new URL(answer.panel).pathname + new URL(answer.panel).search,
    homePanel(slug),
  )
  ok(new URL(answer.chat).pathname.startsWith(`/${slug}/`), answer.chat)
})

test('the frame opens their conversation, with the words they sent, and no one else’s', async () => {
  let at = new URL(answer.panel)
  let launched = await frame(at.pathname + at.search)
  equal(launched.status, 303)
  let to = new URL(launched.headers.get('location')!)
  equal(to.pathname, PANEL)
  ok(to.searchParams.get('ticket'))
  // The words reach the conversation's drawing once its store has taken
  // them, which the answer to the box does not wait for.
  let html = ''
  await until(async () => {
    let page = await frame(to.pathname + to.search, '')
    equal(page.status, 200)
    html = await page.text()
    return html.includes('A sign-up sheet')
  })
  ok(!html.includes('Open full chat'), 'no side-car head')
  // A browser that is not theirs gets no ticket.
  let other = await frame(at.pathname + at.search, '')
  await other.body?.cancel()
  ok(!other.headers.get('location')?.includes('ticket='))
})

test('their email and its code keep the space, and the frame opens on the new sign-in', async () => {
  let form = (path: string, fields: Record<string, string>, with_: string) =>
    k.at(k.host, path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': BROWSER,
        cookie: with_,
      },
      body: new URLSearchParams(fields).toString(),
    })
  let address = 'kept@example.com'
  let asked = await form('/login', { address, return: answer.chat }, cookie)
  await asked.body?.cancel()
  let held = sessionOf(asked) || cookie
  let inn = await form('/login/code', {
    address,
    code: await mailed(k, address),
    return: answer.chat,
  }, held)
  await inn.body?.cancel()
  equal(inn.headers.get('location'), answer.chat)
  let at = new URL(answer.panel)
  let launched = await frame(at.pathname + at.search, sessionOf(inn) || held)
  await launched.body?.cancel()
  ok(launched.headers.get('location')?.includes('ticket='))
})
