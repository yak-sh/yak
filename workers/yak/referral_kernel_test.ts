// A person's invite page through the whole kernel: the dashboard's side
// links it, and it draws their own code, the same on every visit.
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { managePath } from '@yaks/platform/routes'
import { NAVIGATE } from '@yaks/ui/navigate'
import { kernel, signIn } from './probe.ts'
import { codeIn } from '@yaks/platform/referral'

let k = await kernel()
let them = await signIn(k)
let open = async (path: string) =>
  parseHTML(
    await (await k.at('yaks.app', path, {
      headers: { cookie: them.cookie },
    })).text(),
  ).document
let invite = managePath('invite')
let page = await open(invite)
let again = await k.at('yaks.app', invite, {
  headers: { cookie: them.cookie, [NAVIGATE]: '1' },
})
let side = await open(managePath('profile'))
// Someone else, on Billing before their first Invite: the code minted while
// they were there, Invite only reads it.
let other = await signIn(k)
let theirs = (path: string) =>
  k.at('yaks.app', path, { headers: { cookie: other.cookie } })
let billing = await theirs(managePath('billing'))
await theirs(new URL(billing.headers.get('location')!).pathname)
await k.settled()
let first = await k.at('yaks.app', invite, {
  headers: { cookie: other.cookie, [NAVIGATE]: '1' },
})
let codeOf = (d: Document) =>
  codeIn(d.querySelector('.Invite_Words')?.textContent ?? '')
let code = codeOf(page)
let kept = codeOf(parseHTML(await again.text()).document)
let linked = side.querySelector(`.SideNav_Link[href="${invite}"]`)
let mail = page.querySelector('.Invite_Code[href^="mailto:"]')

test("the dashboard links a person's invite, which carries their own code on every visit", () => {
  ok(linked)
  ok(code, 'the page shows the words with a code')
  equal(kept, code)
  ok(mail?.querySelector('svg path'), 'the letter is a code to scan')
  ok(mail?.getAttribute('href')?.includes(code!))
})

test('opening an existing invite reads its referrals with the account shell', () => {
  equal(again.status, 200)
  equal(/\bhops;dur=(\d+)/.exec(again.headers.get('server-timing')!)?.[1], '1')
})

test("a person's first invite reads the code minted while they were elsewhere on the dashboard", async () => {
  equal(first.status, 200)
  equal(/\bhops;dur=(\d+)/.exec(first.headers.get('server-timing')!)?.[1], '1')
  ok(
    codeIn(
      parseHTML(await first.text()).document.querySelector('.Invite_Words')
        ?.textContent ?? '',
    ),
  )
})
